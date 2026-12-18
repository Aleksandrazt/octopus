import { Plus, Trophy, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { NavLink, useParams, useSearchParams } from "react-router";

import {
  Button,
  Chip,
  EmptyState,
  NoResults,
  SearchInput,
  SectionHeader,
  Select,
} from "@/components/ui";
import { SECTIONS } from "@/app/sections";
import { cn } from "@/lib/cn";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

import type { ItemFilter } from "./api";
import {
  useDiaryConnected,
  usePublicationsConnected,
  useImportLivelib,
  useItemList,
  useSyncDiaryLinks,
  useSyncPublicationLinks,
  useTopCreators,
} from "./hooks";
import { ItemCard } from "./ItemCard";
import { CreateItemDialog } from "./ItemForm";
import {
  DEFAULT_SHELF,
  DEFAULT_SORT,
  DEFAULT_STATUS_FILTER,
  isShelfId,
  isSortKey,
  isStatusFilter,
  SHELF_IDS,
  SHELVES,
  SORT_OPTIONS,
  STATUS_FILTERS,
  type SortKey,
  type StatusFilter,
  type TrackerShelf,
} from "./options";

const SEARCH_DELAY_MS = 300;

/** Отбор и сортировка живут в адресе: вкладка открывается в том же виде после перезагрузки */
function useListParams() {
  const [params, setParams] = useSearchParams();
  const statusParam = params.get("status");
  const sortParam = params.get("sort");
  const status: StatusFilter = isStatusFilter(statusParam) ? statusParam : DEFAULT_STATUS_FILTER;
  const sort: SortKey = isSortKey(sortParam) ? sortParam : DEFAULT_SORT;
  const creator = params.get("creator") ?? "";

  const update = (changes: Record<string, string>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        Object.entries(changes).forEach(([key, value]) =>
          value ? next.set(key, value) : next.delete(key),
        );
        return next;
      },
      { replace: true },
    );

  return { status, sort, creator, update };
}

/** Трекер фильмов, сериалов, игр и книг: вкладки, отбор по статусу, топ авторов */
export function TrackerPage() {
  const { shelfId } = useParams();
  const shelf = SHELVES[isShelfId(shelfId) ? shelfId : DEFAULT_SHELF];
  const { status, sort, creator, update } = useListParams();
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [showTop, setShowTop] = useState(false);
  const debouncedSearch = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);
  useSyncDiaryLinks(useDiaryConnected());
  useSyncPublicationLinks(usePublicationsConnected());
  const filter: ItemFilter = {
    kinds: shelf.kinds,
    statuses: status === "all" ? [] : [status],
    search: debouncedSearch || undefined,
    creator: creator || undefined,
  };

  return (
    <div className="flex h-full flex-col">
      <SectionHeader
        section={SECTIONS.tracker}
        actions={
          <>
            {shelf.id === "books" ? <LivelibImport /> : null}
            <Button variant="primary" aria-label="Добавить" onClick={() => setCreating(true)}>
              <Plus className="size-4" />
              <span className="hidden sm:inline">Добавить</span>
            </Button>
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-6 md:px-8">
          <nav aria-label="Разделы трекера" className="flex flex-wrap gap-1">
            {SHELF_IDS.map((id) => {
              const Icon = SHELVES[id].icon;
              return (
                <NavLink
                  key={id}
                  to={`/tracker/${id}`}
                  className={({ isActive }) =>
                    cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm text-muted hover:bg-raised hover:text-ink",
                      (isActive || (id === DEFAULT_SHELF && !shelfId)) &&
                        "bg-indigo-500/15 text-ink",
                    )
                  }
                >
                  <Icon className="size-4" />
                  {SHELVES[id].title}
                </NavLink>
              );
            })}
          </nav>
          <div role="group" aria-label="Статус" className="flex flex-wrap gap-1">
            {STATUS_FILTERS.map((key) => (
              <Chip
                size="md"
                tone="accent"
                key={key}
                pressed={status === key}
                onClick={() => update({ status: key })}
              >
                {key === "all" ? "Все" : shelf.statuses[key]}
              </Chip>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={search}
              onValueChange={setSearch}
              placeholder="Поиск по названию, автору, мыслям"
              aria-label="Поиск"
              className="min-w-48 flex-1"
            />
            <Select
              aria-label="Сортировка"
              className="w-auto"
              value={sort}
              onChange={(event) => update({ sort: event.target.value })}
            >
              {(Object.keys(SORT_OPTIONS) as SortKey[]).map((key) => (
                <option key={key} value={key}>
                  {SORT_OPTIONS[key].label}
                </option>
              ))}
            </Select>
            <Button aria-pressed={showTop} onClick={() => setShowTop((value) => !value)}>
              <Trophy className="size-4" />
              Топ {shelf.creators}
            </Button>
          </div>
          {creator ? (
            <p className="text-sm text-muted">
              Только «{creator}» ·{" "}
              <button
                type="button"
                className="text-accent hover:underline"
                onClick={() => update({ creator: "" })}
              >
                показать всех
              </button>
            </p>
          ) : null}
          {showTop ? (
            <TopCreators shelf={shelf} onPick={(name) => update({ creator: name })} />
          ) : null}
          <ItemGrid
            shelf={shelf}
            filter={filter}
            sortKey={sort}
            onCreate={() => setCreating(true)}
            onReset={() => {
              setSearch("");
              update({ creator: "" });
            }}
          />
        </div>
      </div>
      {creating ? <CreateItemDialog shelf={shelf} open onOpenChange={setCreating} /> : null}
    </div>
  );
}

/** Импорт полки «Прочитано» из HTML-выгрузки LiveLib */
function LivelibImport() {
  const input = useRef<HTMLInputElement>(null);
  const importFile = useImportLivelib();
  return (
    <>
      <Button disabled={importFile.isPending} onClick={() => input.current?.click()}>
        <Upload className="size-4" />
        <span className="hidden sm:inline">
          {importFile.isPending ? "Импорт…" : "Импорт из LiveLib"}
        </span>
      </Button>
      <input
        ref={input}
        type="file"
        accept=".html,.htm,text/html"
        aria-label="Файл выгрузки LiveLib"
        className="sr-only"
        onChange={(event) => {
          const [file] = event.target.files ?? [];
          if (file) {
            importFile.mutate(file);
          }
          event.target.value = "";
        }}
      />
    </>
  );
}

interface TopCreatorsProps {
  readonly shelf: TrackerShelf;
  readonly onPick: (creator: string) => void;
}

/**
 * Топ по байесовскому среднему: у автора с парой работ оценка тянется к средней
 * по разделу, поэтому одна работа на 10 не обходит двадцать работ в среднем на 9
 */
function TopCreators({ shelf, onPick }: TopCreatorsProps) {
  const { data, isPending, isError, error } = useTopCreators(shelf.kinds, true);
  return (
    <section
      aria-label={`Топ ${shelf.creators}`}
      className="rounded-xl border border-line bg-panel p-4"
    >
      <h2 className="text-sm font-semibold">Топ {shelf.creators}</h2>
      <p className="mt-1 text-xs text-muted">
        Взвешенная оценка учитывает, сколько работ ты оценила: пока их мало, она ближе к средней по
        разделу.
      </p>
      {isPending ? <p className="mt-3 text-sm text-muted">Загрузка…</p> : null}
      {isError ? (
        <p role="alert" className="mt-3 text-sm text-red-300">
          Не удалось загрузить топ: {error.message}
        </p>
      ) : null}
      {data && !data.length ? (
        <p className="mt-3 text-sm text-muted">Пока нет оценённых работ с автором.</p>
      ) : null}
      {data?.length ? (
        <ol className="mt-3 flex flex-col gap-1">
          {data.map((entry, index) => (
            <li key={entry.creator}>
              <button
                type="button"
                onClick={() => onPick(entry.creator)}
                className="flex w-full items-center gap-3 rounded-md px-2 py-1 text-left text-sm hover:bg-raised"
              >
                <span className="w-6 text-right text-faint tabular-nums">{index + 1}</span>
                <span className="min-w-0 flex-1 truncate">{entry.creator}</span>
                <span className="text-xs text-muted tabular-nums">
                  {entry.count} шт. · ср. {entry.average.toFixed(1)}
                </span>
                <span className="w-10 text-right font-semibold text-amber-200 tabular-nums">
                  {entry.score.toFixed(2)}
                </span>
              </button>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

interface ItemGridProps {
  readonly shelf: TrackerShelf;
  readonly filter: ItemFilter;
  readonly sortKey: SortKey;
  readonly onCreate: () => void;
  /** Сбрасывает поиск и автора: статус — это вкладка полки, а не фильтр поиска */
  readonly onReset: () => void;
}

function ItemGrid({ shelf, filter, sortKey, onCreate, onReset }: ItemGridProps) {
  const { items, isPending, isError, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useItemList(filter, SORT_OPTIONS[sortKey].sort);
  const Icon = shelf.icon;

  if (isPending) {
    return <p className="text-muted">Загрузка…</p>;
  }
  if (isError) {
    return (
      <p role="alert" className="text-red-300">
        Не удалось загрузить трекер: {error.message}
      </p>
    );
  }
  if (!items.length) {
    if (filter.search || filter.creator) {
      return <NoResults onReset={onReset} />;
    }
    return (
      <EmptyState
        icon={Icon}
        action={
          <Button variant="primary" onClick={onCreate}>
            <Plus className="size-4" />
            Добавить
          </Button>
        }
      >
        Здесь пусто. Добавь то, что хочется, что сейчас идёт или уже позади.
      </EmptyState>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {items.map((item) => (
          <ItemCard key={item.id} item={item} shelf={shelf} />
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
    </div>
  );
}
