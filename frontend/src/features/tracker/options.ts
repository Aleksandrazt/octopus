import { format, parseISO } from "date-fns";
import { ru } from "date-fns/locale/ru";
import { BookOpen, Clapperboard, Gamepad2, ListVideo, type LucideIcon, Tv } from "lucide-react";

import type { ItemSort, TitleKind, TrackStatus } from "./api";

/** Глаголы статусов раздела: «Хочу посмотреть», «Смотрю», «Посмотрела», «Бросила» */
type StatusLabels = Readonly<Record<TrackStatus, string>>;

export interface TrackerShelf {
  readonly id: ShelfId;
  readonly title: string;
  readonly icon: LucideIcon;
  /** Виды позиций, которые показывает вкладка; первый — вид новой позиции по умолчанию */
  readonly kinds: ReadonlyArray<TitleKind>;
  readonly statuses: StatusLabels;
  /** Подпись автора в топе: режиссёры, авторы, студии */
  readonly creators: string;
}

export const SHELF_IDS = ["movies", "shows", "games", "books", "playlists"] as const;
export type ShelfId = (typeof SHELF_IDS)[number];

/** Реестр вкладок трекера: новая вкладка — новая запись */
export const SHELVES: Readonly<Record<ShelfId, TrackerShelf>> = {
  movies: {
    id: "movies",
    title: "Кино",
    icon: Clapperboard,
    kinds: ["movie"],
    statuses: {
      planned: "Хочу посмотреть",
      in_progress: "Смотрю",
      completed: "Посмотрела",
      dropped: "Бросила",
    },
    creators: "режиссёров",
  },
  shows: {
    id: "shows",
    title: "Сериалы и аниме",
    icon: Tv,
    kinds: ["series", "anime", "cartoon"],
    statuses: {
      planned: "Хочу посмотреть",
      in_progress: "Смотрю",
      completed: "Посмотрела",
      dropped: "Бросила",
    },
    creators: "режиссёров и студий",
  },
  games: {
    id: "games",
    title: "Игры",
    icon: Gamepad2,
    kinds: ["game"],
    statuses: {
      planned: "Хочу пройти",
      in_progress: "Играю",
      completed: "Прошла",
      dropped: "Бросила",
    },
    creators: "разработчиков",
  },
  books: {
    id: "books",
    title: "Книги",
    icon: BookOpen,
    kinds: ["book"],
    statuses: {
      planned: "Хочу прочитать",
      in_progress: "Читаю",
      completed: "Прочитала",
      dropped: "Бросила",
    },
    creators: "авторов",
  },
  playlists: {
    id: "playlists",
    title: "Плейлисты",
    icon: ListVideo,
    kinds: ["playlist"],
    statuses: {
      planned: "Хочу посмотреть",
      in_progress: "Смотрю",
      completed: "Досмотрела",
      dropped: "Бросила",
    },
    creators: "каналов",
  },
};

export const DEFAULT_SHELF: ShelfId = "movies";

export const KIND_LABELS: Readonly<Record<TitleKind, string>> = {
  movie: "Фильм",
  series: "Сериал",
  anime: "Аниме",
  cartoon: "Мультфильм",
  game: "Игра",
  book: "Книга",
  playlist: "Плейлист",
};

/** Подпись автора в форме и карточке по виду позиции */
export const CREATOR_LABELS: Readonly<Record<TitleKind, string>> = {
  movie: "Режиссёр",
  series: "Режиссёр",
  anime: "Студия",
  cartoon: "Режиссёр",
  game: "Разработчик",
  book: "Автор",
  playlist: "Канал",
};

/** Виды с сериями: у них есть сезон, серия и кнопка «+1 серия» */
export const EPISODIC_KINDS: ReadonlySet<TitleKind> = new Set(["series", "anime", "cartoon"]);

/** Подписи прогресса: серии у сериалов, страницы у книг */
export const PROGRESS_LABELS: Partial<
  Readonly<Record<TitleKind, { readonly current: string; readonly total: string }>>
> = {
  series: { current: "Серия", total: "Всего серий" },
  anime: { current: "Серия", total: "Всего серий" },
  cartoon: { current: "Серия", total: "Всего серий" },
  book: { current: "Страница", total: "Всего страниц" },
  playlist: { current: "Ролик", total: "Всего роликов" },
};

/** Кнопка «+1» на карточке того, что сейчас смотришь: следующая серия или ролик */
export const NEXT_STEP_LABELS: Partial<Readonly<Record<TitleKind, string>>> = {
  series: "+1 серия",
  anime: "+1 серия",
  cartoon: "+1 серия",
  playlist: "+1 ролик",
};

export const STATUS_TONES: Readonly<Record<TrackStatus, string>> = {
  planned: "bg-sky-400/15 text-sky-200",
  in_progress: "bg-amber-400/15 text-amber-200",
  completed: "bg-emerald-400/15 text-emerald-200",
  dropped: "bg-zinc-400/15 text-zinc-300",
};

/** Вкладки статусов; «Все» показывает весь раздел */
export const STATUS_FILTERS = ["all", "planned", "in_progress", "completed", "dropped"] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];
/** При открытии трекера показываем то, что сейчас в работе */
export const DEFAULT_STATUS_FILTER: StatusFilter = "in_progress";

export const SORT_OPTIONS = {
  newest: { label: "Новые сверху", sort: { field: "created_at", direction: "desc" } },
  rating: { label: "Сначала с высокой оценкой", sort: { field: "rating", direction: "desc" } },
  finished: { label: "Недавно завершённые", sort: { field: "finished_at", direction: "desc" } },
  creator: { label: "По автору", sort: { field: "creator", direction: "asc" } },
  title: { label: "По названию", sort: { field: "title", direction: "asc" } },
} as const satisfies Record<string, { label: string; sort: ItemSort }>;

export type SortKey = keyof typeof SORT_OPTIONS;
export const DEFAULT_SORT: SortKey = "newest";

/** Шкала оценки совпадает с Rating в services/tracker/schema/item.py */
export const MAX_RATING = 10;

export function isShelfId(value: string | undefined): value is ShelfId {
  return SHELF_IDS.some((id) => id === value);
}

export function isStatusFilter(value: string | null): value is StatusFilter {
  return STATUS_FILTERS.some((status) => status === value);
}

export function isSortKey(value: string | null): value is SortKey {
  return value !== null && value in SORT_OPTIONS;
}

/** Вкладка, на которой лежит позиция этого вида */
export function shelfOf(kind: TitleKind): TrackerShelf {
  return Object.values(SHELVES).find((shelf) => shelf.kinds.includes(kind)) ?? SHELVES.movies;
}

/** «1 декабря 2026» из даты YYYY-MM-DD */
export function formatDate(value: string): string {
  return format(parseISO(value), "d MMMM yyyy", { locale: ru });
}

/**
 * «С2 · серия 5 из 12», «стр. 120 из 400», «ролик 7 из 40 · осталось 33»
 * или пусто, если прогресса нет
 */
export function progressText(
  kind: TitleKind,
  season: number | null,
  progress: number | null,
  total: number | null,
): string | null {
  if (progress === null) {
    return null;
  }
  const of = total ? ` из ${total}` : "";
  if (kind === "book") {
    return `стр. ${progress}${of}`;
  }
  if (kind === "playlist") {
    const left = total && total > progress ? ` · осталось ${total - progress}` : "";
    return `ролик ${progress}${of}${left}`;
  }
  const seasonText = season ? `С${season} · ` : "";
  return `${seasonText}серия ${progress}${of}`;
}
