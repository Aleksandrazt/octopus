import { Landmark, Plus } from "lucide-react";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";

import {
  ActionButton,
  Button,
  EmptyState,
  InlineNotice,
  NoResults,
  SearchInput,
  LoadingNote,
  SideFilters,
} from "@/components/ui";
import { cn } from "@/lib/cn";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

import { WORK_KINDS, type WorkFilter, type WorkKind } from "./api";
import { WorkCard } from "./Artwork";
import { ActiveFilters, CollectionNav, type FilterKey } from "./CollectionNav";
import { useOverview, useWorks } from "./hooks";
import { MuseumLayout } from "./MuseumLayout";
import { CreateWorkDialog } from "./WorkForm";

const SEARCH_DELAY_MS = 300;

function isWorkKind(value: string | null): value is WorkKind {
  return WORK_KINDS.some((kind) => kind === value);
}

/** Отбор коллекции живёт в адресе: страница открывается в том же виде по ссылке */
function useCollectionParams() {
  const [params, setParams] = useSearchParams();
  const kind = params.get("kind");
  const century = Number.parseInt(params.get("century") ?? "", 10);
  const filter: WorkFilter = {
    kind: isWorkKind(kind) ? kind : undefined,
    author: params.get("author") ?? undefined,
    tag: params.get("tag") ?? undefined,
    century: Number.isNaN(century) ? undefined : century,
    seenAt: params.get("place") ?? undefined,
  };
  const choose = (key: FilterKey, value: string | number | undefined) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value === undefined || next.get(key) === String(value)) {
          next.delete(key);
        } else {
          next.set(key, String(value));
        }
        return next;
      },
      { replace: true },
    );
  const reset = () => setParams({}, { replace: true });
  return { filter, choose, reset };
}

/** Коллекция: навигация по авторам, видам, векам, тегам и местам и сетка работ */
export function CollectionPage() {
  const { filter, choose, reset } = useCollectionParams();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const debouncedSearch = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);
  const fullFilter: WorkFilter = { ...filter, search: debouncedSearch || undefined };
  const filtered = Object.values(fullFilter).some((value) => value !== undefined);
  const overview = useOverview();
  // Пока число работ неизвестно, место под навигацию занято: иначе сетка потом сдвинется
  const hasNav = overview.isPending || Boolean(overview.data?.total);

  return (
    <MuseumLayout
      actions={
        <ActionButton
          variant="primary"
          icon={Plus}
          label="Добавить работу"
          onClick={() => setCreating(true)}
        />
      }
    >
      <div
        className={cn(
          "mx-auto grid max-w-7xl gap-6 px-4 py-6 md:px-8",
          // Без работ навигации нет: колонка под неё сжала бы пустое состояние
          hasNav && "lg:grid-cols-[240px_minmax(0,1fr)]",
        )}
      >
        {hasNav ? (
          <SideFilters label="Авторы, эпохи и теги" sideFrom="lg" choice={JSON.stringify(filter)}>
            <CollectionNav filter={filter} onChoose={choose} />
          </SideFilters>
        ) : null}
        <section aria-label="Работы" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={search}
              onValueChange={setSearch}
              placeholder="Название, автор, место или заметка"
              aria-label="Поиск по коллекции"
              className="min-w-48 flex-1"
            />
            <ActiveFilters filter={filter} onChoose={choose} />
          </div>
          <WorkGrid
            filter={fullFilter}
            filtered={filtered}
            onCreate={() => setCreating(true)}
            onReset={() => {
              setSearch("");
              reset();
            }}
          />
        </section>
      </div>
      {creating ? (
        <CreateWorkDialog
          open
          onOpenChange={setCreating}
          onCreated={(id) => void navigate(`/museum/works/${id}`)}
        />
      ) : null}
    </MuseumLayout>
  );
}

interface WorkGridProps {
  readonly filter: WorkFilter;
  readonly filtered: boolean;
  readonly onCreate: () => void;
  readonly onReset: () => void;
}

function WorkGrid({ filter, filtered, onCreate, onReset }: WorkGridProps) {
  const { works, isPending, isError, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useWorks(filter);
  if (isPending) {
    return <LoadingNote />;
  }
  if (isError) {
    return <InlineNotice>Не удалось загрузить коллекцию: {error.message}</InlineNotice>;
  }
  if (!works.length) {
    return filtered ? (
      <NoResults onReset={onReset} />
    ) : (
      <EmptyState
        icon={Landmark}
        action={
          <Button variant="primary" onClick={onCreate}>
            <Plus className="size-4" />
            Добавить первую работу
          </Button>
        }
      >
        Здесь будет твой личный музей: картины, фотографии и другие работы, которые понравились.
        Запиши автора, где увидела, и собери свои залы.
      </EmptyState>
    );
  }
  return (
    <>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 xl:grid-cols-4">
        {works.map((work) => (
          <WorkCard key={work.id} work={work} />
        ))}
      </ul>
      {hasNextPage ? (
        <Button
          className="self-center"
          disabled={isFetchingNextPage}
          onClick={() => void fetchNextPage()}
        >
          {isFetchingNextPage ? "Загрузка…" : "Показать ещё"}
        </Button>
      ) : null}
    </>
  );
}
