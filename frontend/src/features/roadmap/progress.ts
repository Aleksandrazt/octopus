import type {
  ItemPriority,
  ItemStatus,
  PlanItem,
  PlanPart,
  PlanSection,
  ProgressState,
} from "./api";

/** Подпись и цвет состояния раздела */
export const PROGRESS_VIEWS = {
  done: { label: "Сделано", badge: "bg-emerald-500/15 text-emerald-300", bar: "bg-emerald-400" },
  in_progress: { label: "В работе", badge: "bg-amber-500/15 text-amber-300", bar: "bg-amber-400" },
  planned: { label: "Впереди", badge: "bg-sky-500/15 text-sky-300", bar: "bg-sky-400" },
  notes: { label: "Пусто", badge: "bg-raised text-muted", bar: "bg-faint" },
} as const satisfies Record<ProgressState, { label: string; badge: string; bar: string }>;

/** Подпись и цвет состояния пункта */
export const STATUS_VIEWS = {
  planned: { label: "Впереди", tone: "text-faint" },
  in_progress: { label: "В работе", tone: "text-amber-300" },
  done: { label: "Сделано", tone: "text-emerald-400" },
  cancelled: { label: "Отменено", tone: "text-faint line-through" },
} as const satisfies Record<ItemStatus, { label: string; tone: string }>;

/** Подпись и цвет приоритета: от важного к неважному */
export const PRIORITY_VIEWS = {
  high: { label: "Высокий", badge: "bg-rose-500/15 text-rose-300", rank: 0 },
  medium: { label: "Средний", badge: "bg-amber-500/15 text-amber-300", rank: 1 },
  low: { label: "Низкий", badge: "bg-sky-500/15 text-sky-300", rank: 2 },
} as const satisfies Record<ItemPriority, { label: string; badge: string; rank: number }>;

/** Пункт без приоритета при сортировке по важности идёт после низкого */
const NO_PRIORITY_RANK = 3;

/** Отбор по состоянию пункта; значение живёт в адресе ?status= */
export const STATUS_FILTERS = {
  all: { label: "Все", matches: () => true },
  planned: { label: "Впереди", matches: (status: ItemStatus) => status === "planned" },
  in_progress: { label: "В работе", matches: (status: ItemStatus) => status === "in_progress" },
  done: { label: "Сделано", matches: (status: ItemStatus) => status === "done" },
  cancelled: { label: "Отменено", matches: (status: ItemStatus) => status === "cancelled" },
} as const satisfies Record<string, { label: string; matches: (status: ItemStatus) => boolean }>;

/** Отбор по приоритету; значение живёт в адресе ?priority= */
export const PRIORITY_FILTERS = {
  all: { label: "Любой приоритет", matches: () => true },
  high: { label: "Высокий", matches: (p: ItemPriority | null) => p === "high" },
  medium: { label: "Средний", matches: (p: ItemPriority | null) => p === "medium" },
  low: { label: "Низкий", matches: (p: ItemPriority | null) => p === "low" },
  none: { label: "Без приоритета", matches: (p: ItemPriority | null) => p === null },
} as const satisfies Record<
  string,
  { label: string; matches: (priority: ItemPriority | null) => boolean }
>;

/** Порядок пунктов в разделе; значение живёт в адресе ?sort= */
export const SORTS = {
  order: { label: "По порядку" },
  priority: { label: "Сначала важные" },
} as const;

export type StatusFilter = keyof typeof STATUS_FILTERS;
export type PriorityFilter = keyof typeof PRIORITY_FILTERS;
export type SortKey = keyof typeof SORTS;

export interface RoadmapFilters {
  readonly status: StatusFilter;
  readonly priority: PriorityFilter;
  /** Скрыть сделанные и отменённые пункты */
  readonly hideDone: boolean;
  readonly query: string;
  readonly sort: SortKey;
}

/** Параметры адреса */
const PARAMS = { status: "status", priority: "priority", hide: "hide", query: "q", sort: "sort" };
const HIDE_DONE = "done";
/** Состояния, которые прячет «Скрыть сделанное» */
const FINISHED: ReadonlySet<ItemStatus> = new Set(["done", "cancelled"]);

export const DEFAULT_FILTERS: RoadmapFilters = {
  status: "all",
  priority: "all",
  hideDone: false,
  query: "",
  sort: "order",
};

function oneOf<T extends string>(
  options: Record<T, unknown>,
  value: string | null,
  fallback: T,
): T {
  return value !== null && Object.hasOwn(options, value) ? (value as T) : fallback;
}

export function readFilters(params: URLSearchParams): RoadmapFilters {
  return {
    status: oneOf(STATUS_FILTERS, params.get(PARAMS.status), DEFAULT_FILTERS.status),
    priority: oneOf(PRIORITY_FILTERS, params.get(PARAMS.priority), DEFAULT_FILTERS.priority),
    hideDone: params.get(PARAMS.hide) === HIDE_DONE,
    query: params.get(PARAMS.query) ?? "",
    sort: oneOf(SORTS, params.get(PARAMS.sort), DEFAULT_FILTERS.sort),
  };
}

/** Параметры адреса без значений по умолчанию, чтобы адрес оставался коротким */
export function filterParams(filters: RoadmapFilters): Record<string, string> {
  const params: Record<string, string> = {};
  if (filters.status !== DEFAULT_FILTERS.status) params[PARAMS.status] = filters.status;
  if (filters.priority !== DEFAULT_FILTERS.priority) params[PARAMS.priority] = filters.priority;
  if (filters.hideDone) params[PARAMS.hide] = HIDE_DONE;
  if (filters.query.trim()) params[PARAMS.query] = filters.query;
  if (filters.sort !== DEFAULT_FILTERS.sort) params[PARAMS.sort] = filters.sort;
  return params;
}

/** Отбор пунктов включён: тогда разделы без подходящих пунктов не показываются */
export function isFiltering(filters: RoadmapFilters): boolean {
  return (
    filters.status !== "all" ||
    filters.priority !== "all" ||
    filters.hideDone ||
    filters.query.trim() !== ""
  );
}

function matches(item: PlanItem, filters: RoadmapFilters, query: string): boolean {
  return (
    STATUS_FILTERS[filters.status].matches(item.status) &&
    PRIORITY_FILTERS[filters.priority].matches(item.priority) &&
    !(filters.hideDone && FINISHED.has(item.status)) &&
    (!query || item.text.toLocaleLowerCase("ru").includes(query))
  );
}

function priorityRank(item: PlanItem): number {
  return item.priority ? PRIORITY_VIEWS[item.priority].rank : NO_PRIORITY_RANK;
}

export interface VisibleSection {
  readonly section: PlanSection;
  readonly items: ReadonlyArray<PlanItem>;
}

export interface VisiblePart {
  readonly part: PlanPart;
  readonly sections: ReadonlyArray<VisibleSection>;
}

/** Части и разделы с отобранными и упорядоченными пунктами */
export function visibleParts(
  parts: ReadonlyArray<PlanPart>,
  filters: RoadmapFilters,
): VisiblePart[] {
  const filtering = isFiltering(filters);
  const query = filters.query.trim().toLocaleLowerCase("ru");
  return parts
    .map((part) => ({
      part,
      sections: part.sections
        .map((section) => {
          const items = section.items.filter((item) => matches(item, filters, query));
          if (filters.sort === "priority") {
            items.sort((a, b) => priorityRank(a) - priorityRank(b));
          }
          return { section, items };
        })
        .filter(({ items }) => !filtering || items.length > 0),
    }))
    .filter(({ sections }) => !filtering || sections.length > 0);
}

/** Якорь части на странице: к нему страница листается после добавления */
export function partAnchor(partId: string): string {
  return `part-${partId}`;
}
