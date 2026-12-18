import { Landmark, Plus, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";

import { Button, EmptyState, NoResults, SearchInput } from "@/components/ui";
import { cn } from "@/lib/cn";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

import { WORK_KINDS, type Group, type WorkFilter, type WorkKind } from "./api";
import { ArtworkImage, WorkCard } from "./Artwork";
import { useOverview, useWorks } from "./hooks";
import { MuseumLayout } from "./MuseumLayout";
import { centuryLabel, KIND_LABELS, worksWord } from "./options";
import { CreateWorkDialog } from "./WorkForm";

const SEARCH_DELAY_MS = 300;
/** Сколько авторов и тегов показывать до кнопки «Ещё» */
const GROUP_PREVIEW = 8;

type FilterKey = "kind" | "author" | "tag" | "century" | "place";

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
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const debouncedSearch = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);
  const fullFilter: WorkFilter = { ...filter, search: debouncedSearch || undefined };
  const filtered = Object.values(fullFilter).some((value) => value !== undefined);
  const hasWorks = Boolean(useOverview().data?.total);

  return (
    <MuseumLayout
      actions={
        <Button variant="primary" aria-label="Добавить работу" onClick={() => setCreating(true)}>
          <Plus className="size-4" />
          <span className="hidden sm:inline">Добавить работу</span>
        </Button>
      }
    >
      <div
        className={cn(
          "mx-auto grid max-w-7xl gap-6 px-4 py-6 md:px-8",
          // Без работ навигации нет: колонка под неё сжала бы пустое состояние
          hasWorks && "lg:grid-cols-[240px_minmax(0,1fr)]",
        )}
      >
        {hasWorks ? <CollectionNav filter={filter} onChoose={choose} /> : null}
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
      {creating ? <CreateWorkDialog open onOpenChange={setCreating} /> : null}
    </MuseumLayout>
  );
}

interface NavProps {
  readonly filter: WorkFilter;
  readonly onChoose: (key: FilterKey, value: string | number | undefined) => void;
}

/** Обобщения коллекции: группы с числом работ; повторный выбор снимает отбор */
function CollectionNav({ filter, onChoose }: NavProps) {
  const { data: overview } = useOverview();
  if (!overview) {
    return null;
  }
  return (
    <nav aria-label="Навигация по коллекции" className="flex flex-col gap-5 text-sm">
      <p className="text-muted">
        В музее <span className="font-semibold text-ink">{overview.total}</span>{" "}
        {worksWord(overview.total)}
      </p>
      <GroupList
        title="Авторы"
        groups={overview.authors}
        selected={(key) => key.toLowerCase() === filter.author?.toLowerCase()}
        label={(key) => key}
        onPick={(key) => onChoose("author", key)}
        withCovers
      />
      <GroupList
        title="Виды"
        groups={overview.kinds}
        selected={(key) => key === filter.kind}
        label={(key) => KIND_LABELS[key]}
        onPick={(key) => onChoose("kind", key)}
      />
      <GroupList
        title="Эпохи"
        groups={[...overview.centuries].sort((a, b) => a.key - b.key)}
        selected={(key) => key === filter.century}
        label={centuryLabel}
        onPick={(key) => onChoose("century", key)}
      />
      <GroupList
        title="Теги"
        groups={overview.tags}
        selected={(key) => key === filter.tag}
        label={(key) => `#${key}`}
        onPick={(key) => onChoose("tag", key)}
      />
      <GroupList
        title="Где увидела"
        groups={overview.places}
        selected={(key) => key.toLowerCase() === filter.seenAt?.toLowerCase()}
        label={(key) => key}
        onPick={(key) => onChoose("place", key)}
      />
    </nav>
  );
}

interface GroupListProps<K> {
  readonly title: string;
  readonly groups: ReadonlyArray<Group<K>>;
  readonly selected: (key: K) => boolean;
  readonly label: (key: K) => string;
  readonly onPick: (key: K) => void;
  /** Показывать миниатюру последней работы группы, как у авторов */
  readonly withCovers?: boolean;
}

function GroupList<K extends string | number>({
  title,
  groups,
  selected,
  label,
  onPick,
  withCovers = false,
}: GroupListProps<K>) {
  const [expanded, setExpanded] = useState(false);
  if (!groups.length) {
    return null;
  }
  const visible = expanded ? groups : groups.slice(0, GROUP_PREVIEW);
  return (
    <section aria-label={title} className="flex flex-col gap-1">
      <h2 className="text-xs font-semibold tracking-wide text-faint uppercase">{title}</h2>
      <ul className="flex flex-col">
        {visible.map((group) => (
          <li key={group.key}>
            <button
              type="button"
              aria-pressed={selected(group.key)}
              onClick={() => onPick(group.key)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-muted hover:bg-white/5 hover:text-ink",
                selected(group.key) && "bg-amber-300/15 text-ink",
              )}
            >
              {withCovers ? (
                <ArtworkImage
                  imageId={group.coverImageId}
                  alt=""
                  className="size-6 shrink-0 rounded"
                />
              ) : null}
              <span className="min-w-0 flex-1 truncate">{label(group.key)}</span>
              <span className="text-xs text-faint">{group.count}</span>
            </button>
          </li>
        ))}
      </ul>
      {groups.length > GROUP_PREVIEW ? (
        <button
          type="button"
          className="self-start px-2 text-xs text-accent hover:underline"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Свернуть" : `Ещё ${groups.length - GROUP_PREVIEW}`}
        </button>
      ) : null}
    </section>
  );
}

/** Выбранные отборы плашками: крестик снимает отбор */
function ActiveFilters({ filter, onChoose }: NavProps) {
  const chips: ReadonlyArray<[FilterKey, string | undefined]> = [
    ["author", filter.author],
    ["kind", filter.kind && KIND_LABELS[filter.kind]],
    ["century", filter.century === undefined ? undefined : centuryLabel(filter.century)],
    ["tag", filter.tag && `#${filter.tag}`],
    ["place", filter.seenAt],
  ];
  return chips
    .filter(([, text]) => text)
    .map(([key, text]) => (
      <FilterChip key={key} onRemove={() => onChoose(key, undefined)}>
        {text}
      </FilterChip>
    ));
}

function FilterChip({
  children,
  onRemove,
}: {
  readonly children: ReactNode;
  readonly onRemove: () => void;
}) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-300/15 py-1 pr-1 pl-3 text-sm">
      {children}
      <button
        type="button"
        aria-label={`Снять отбор: ${String(children)}`}
        className="rounded-full p-0.5 hover:bg-white/10"
        onClick={onRemove}
      >
        <X className="size-3.5" />
      </button>
    </span>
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
    return <p className="text-muted">Загрузка…</p>;
  }
  if (isError) {
    return (
      <p role="alert" className="text-red-300">
        Не удалось загрузить коллекцию: {error.message}
      </p>
    );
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
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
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
