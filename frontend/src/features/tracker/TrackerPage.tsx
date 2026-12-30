import { Plus, Upload } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate, useParams, useSearchParams } from "react-router";

import {
  ActionButton,
  Button,
  Chip,
  EmptyState,
  FilterBar,
  FilterMenu,
  InlineNotice,
  NoResults,
  SearchInput,
  SectionHeader,
  Select,
  LoadingNote,
  CHIP_STRIP_CLASS,
  filterControlClassName,
  TAB_TRACK_CLASS,
  tabClassName,
} from "@/components/ui";
import { SECTIONS } from "@/app/sections";
import { keysOf } from "@/lib/choices";
import { cn } from "@/lib/cn";
import { useCurrentInView } from "@/lib/useCurrentInView";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

import type { ItemFilter, TrackedItem } from "./api";
import { repeatedTitles, titleKey } from "./duplicates";
import {
  useDiaryConnected,
  usePublicationsConnected,
  useImportLivelib,
  useItemList,
  useRememberItem,
  useSyncDiaryLinks,
  useSyncPublicationLinks,
} from "./hooks";
import { ItemCard } from "./ItemCard";
import { CreateItemDialog } from "./ItemForm";
import { LinkedItem } from "./LinkedItem";
import { OpenedItem, type ItemWindow, type OpenedItemState } from "./OpenedItem";
import {
  DEFAULT_SHELF,
  DEFAULT_SORT,
  DEFAULT_STATUS_FILTER,
  isShelfId,
  isSortKey,
  isStatusFilter,
  SHELF_IDS,
  sortLabel,
  SHELVES,
  SORT_OPTIONS,
  STATUS_FILTERS,
  type ShelfId,
  type SortKey,
  type StatusFilter,
  type TrackerShelf,
} from "./options";
import { TopCreators } from "./TopCreators";

const SEARCH_DELAY_MS = 300;

/** Отбор и сортировка живут в адресе: вкладка открывается в том же виде после перезагрузки */
function useListParams() {
  const [params, setParams] = useSearchParams();
  const statusParam = params.get("status");
  const sortParam = params.get("sort");
  const status: StatusFilter = isStatusFilter(statusParam) ? statusParam : DEFAULT_STATUS_FILTER;
  const sort: SortKey = isSortKey(sortParam) ? sortParam : DEFAULT_SORT;
  const creator = params.get("creator") ?? "";
  // Позиция, на которую сослались из другого раздела: открывается в окне правки
  const linkedItem = params.get("item");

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

  return { status, sort, creator, linkedItem, update };
}

/** Трекер фильмов, сериалов, игр и книг: вкладки, отбор по статусу, топ авторов */
export function TrackerPage() {
  const { shelfId } = useParams();
  const shelves = useCurrentInView<HTMLElement>();
  const statuses = useCurrentInView<HTMLDivElement>();
  const shelf = SHELVES[isShelfId(shelfId) ? shelfId : DEFAULT_SHELF];
  const { status, sort, creator, linkedItem, update } = useListParams();
  const [search, setSearch] = useState("");
  const [opened, setOpened] = useState<OpenedItemState | null>(null);
  const rememberItem = useRememberItem();
  // Поиск и открытое окно принадлежат вкладке, как и статус в адресе: при её смене сбрасываются
  const [searchShelf, setSearchShelf] = useState(shelf.id);
  if (searchShelf !== shelf.id) {
    setSearchShelf(shelf.id);
    setSearch("");
    setOpened(null);
  }
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const { search: query } = useLocation();
  // Позиция по ссылке лежит на другой полке: переходим на неё, сохраняя параметры адреса
  const openShelf = useCallback(
    (id: ShelfId) => void navigate(`/tracker/${id}${query}`, { replace: true }),
    [navigate, query],
  );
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
            <ActionButton
              variant="primary"
              icon={Plus}
              label="Добавить"
              onClick={() => setCreating(true)}
            />
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-6 md:px-8">
          {/* Полка и статус в один ряд, если помещаются целиком */}
          <div className="@container">
            <div className="flex flex-col gap-3 @5xl:flex-row @5xl:justify-between">
              <nav
                ref={shelves}
                aria-label="Разделы трекера"
                className={cn(TAB_TRACK_CLASS, "self-start")}
              >
                {SHELF_IDS.map((id) => {
                  const Icon = SHELVES[id].icon;
                  return (
                    <NavLink
                      key={id}
                      to={`/tracker/${id}`}
                      className={({ isActive }) =>
                        tabClassName(isActive || (id === DEFAULT_SHELF && !shelfId))
                      }
                    >
                      <Icon className="size-4" />
                      {SHELVES[id].title}
                    </NavLink>
                  );
                })}
              </nav>
              <div ref={statuses} role="group" aria-label="Статус" className={CHIP_STRIP_CLASS}>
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
            </div>
          </div>
          <FilterBar
            active={Boolean(creator)}
            onReset={() => update({ creator: "" })}
            lead={
              <SearchInput
                value={search}
                onValueChange={setSearch}
                clearable
                placeholder="Поиск по названию, автору, заметкам"
                aria-label="Поиск"
              />
            }
          >
            <FilterMenu
              label={`Топ ${shelf.creators}`}
              chosen={creator}
              choice={creator}
              className="w-96 p-3"
            >
              <TopCreators shelf={shelf} onPick={(name) => update({ creator: name })} />
            </FilterMenu>
            <Select
              aria-label="Сортировка"
              className={filterControlClassName(false)}
              value={sort}
              onChange={(event) => update({ sort: event.target.value })}
            >
              {keysOf(SORT_OPTIONS).map((key) => (
                <option key={key} value={key}>
                  {sortLabel(key, shelf)}
                </option>
              ))}
            </Select>
          </FilterBar>
          <ItemGrid
            shelf={shelf}
            filter={filter}
            sortKey={sort}
            onOpen={(item, window) => {
              rememberItem(item);
              setOpened({ item, window });
            }}
            onCreate={() => setCreating(true)}
            onReset={() => {
              setSearch("");
              update({ creator: "" });
            }}
          />
        </div>
      </div>
      {creating ? <CreateItemDialog shelf={shelf} open onOpenChange={setCreating} /> : null}
      {opened ? <OpenedItem {...opened} shelf={shelf} onClose={() => setOpened(null)} /> : null}
      {linkedItem ? (
        <LinkedItem
          id={linkedItem}
          shelfId={shelf.id}
          onShelf={openShelf}
          onClose={() => update({ item: "" })}
        />
      ) : null}
    </div>
  );
}

/** Импорт полки «Прочитано» из HTML-выгрузки LiveLib */
function LivelibImport() {
  const input = useRef<HTMLInputElement>(null);
  const importFile = useImportLivelib();
  return (
    <>
      <ActionButton
        icon={Upload}
        label="Импорт из LiveLib"
        pendingLabel="Импорт…"
        pending={importFile.isPending}
        onClick={() => input.current?.click()}
      />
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

interface ItemGridProps {
  readonly shelf: TrackerShelf;
  readonly filter: ItemFilter;
  readonly sortKey: SortKey;
  readonly onOpen: (item: TrackedItem, window: ItemWindow) => void;
  readonly onCreate: () => void;
  /** Сбрасывает поиск и автора: статус — это вкладка полки, а не фильтр поиска */
  readonly onReset: () => void;
}

function ItemGrid({ shelf, filter, sortKey, onOpen, onCreate, onReset }: ItemGridProps) {
  const { items, isPending, isError, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useItemList(filter, SORT_OPTIONS[sortKey].sort);
  const Icon = shelf.icon;
  const repeated = repeatedTitles(items);

  if (isPending) {
    return <LoadingNote />;
  }
  if (isError) {
    return <InlineNotice>Не удалось загрузить трекер: {error.message}</InlineNotice>;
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
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 xl:grid-cols-4">
        {items.map((item) => (
          <ItemCard
            key={item.id}
            item={item}
            shelf={shelf}
            repeated={repeated.has(titleKey(item.title))}
            onOpen={(window) => onOpen(item, window)}
          />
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
