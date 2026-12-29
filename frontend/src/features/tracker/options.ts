import { BookOpen, Clapperboard, Gamepad2, ListVideo, type LucideIcon, Tv } from "lucide-react";

import { buttonClassName } from "@/components/ui/styles";

import { TITLE_KINDS, type ItemSort, type TitleKind, type TrackStatus } from "./api";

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
  /** Сортировка по автору в словах вкладки: «По каналу», «По режиссёру» */
  readonly creatorSort: string;
}

export const SHELF_IDS = ["books", "movies", "shows", "games", "playlists"] as const;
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
    creatorSort: "По режиссёру",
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
    creatorSort: "По режиссёру или студии",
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
    creatorSort: "По разработчику",
  },
  books: {
    id: "books",
    title: "Книги",
    icon: BookOpen,
    kinds: ["book", "audiobook"],
    statuses: {
      planned: "Хочу прочитать",
      in_progress: "Читаю",
      completed: "Прочитала",
      dropped: "Бросила",
    },
    creators: "авторов",
    creatorSort: "По автору",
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
    creatorSort: "По каналу",
  },
};

export const DEFAULT_SHELF: ShelfId = "books";

export const KIND_LABELS: Readonly<Record<TitleKind, string>> = {
  movie: "Фильм",
  series: "Сериал",
  anime: "Аниме",
  cartoon: "Мультфильм",
  game: "Игра",
  book: "Книга",
  playlist: "Плейлист",
  audiobook: "Аудиокнига",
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
  audiobook: "Автор",
};

/** Виды, у которых автор той же роли: режиссёры фильмов подсказываются и для сериалов */
export function sameCreatorKinds(kind: TitleKind): TitleKind[] {
  return TITLE_KINDS.filter((other) => CREATOR_LABELS[other] === CREATOR_LABELS[kind]);
}

/** Платформы игр для выбора: новая платформа — новая строка */
export const GAME_PLATFORMS: ReadonlyArray<string> = [
  "PC",
  "PlayStation 5",
  "PlayStation 4",
  "Xbox Series X|S",
  "Xbox One",
  "Nintendo Switch 2",
  "Nintendo Switch",
  "Steam Deck",
  "iOS",
  "Android",
  "VR",
];

/** Виды с сериями: у них есть сезон, серия и кнопка «+1 серия» */
export const EPISODIC_KINDS: ReadonlySet<TitleKind> = new Set(["series", "anime", "cartoon"]);

/** Виды, у которых аудиофайлы — главы. Совпадают с CHAPTER_KINDS в services/tracker/enums.py */
export const CHAPTER_KINDS: ReadonlySet<TitleKind> = new Set(["book", "audiobook"]);

/** Виды, у которых прогресс уточняется сезоном или томом, и подпись этого поля */
export const SEASON_LABELS: Partial<Readonly<Record<TitleKind, string>>> = {
  series: "Сезон",
  anime: "Сезон",
  cartoon: "Сезон",
  audiobook: "Том",
};

/** Подписи прогресса: серии у сериалов, страницы у книг */
export const PROGRESS_LABELS: Partial<
  Readonly<Record<TitleKind, { readonly current: string; readonly total: string }>>
> = {
  series: { current: "Серия", total: "Всего серий" },
  anime: { current: "Серия", total: "Всего серий" },
  cartoon: { current: "Серия", total: "Всего серий" },
  book: { current: "Страница", total: "Всего страниц" },
  playlist: { current: "Ролик", total: "Всего роликов" },
  audiobook: { current: "Глава", total: "Всего глав" },
};

/** Кнопка «+1» на карточке того, что сейчас смотришь: следующая серия или ролик */
export const NEXT_STEP_LABELS: Partial<Readonly<Record<TitleKind, string>>> = {
  series: "+1 серия",
  anime: "+1 серия",
  cartoon: "+1 серия",
  playlist: "+1 ролик",
  audiobook: "+1 глава",
};

/** Завершённое или брошенное: у него есть дата окончания, его можно начать заново */
export function isFinished(status: TrackStatus): boolean {
  return status === "completed" || status === "dropped";
}

/** Глагол повтора завершённого по виду позиции */
export const RESTART_LABELS: Readonly<Record<TitleKind, string>> = {
  movie: "Пересмотреть",
  series: "Пересмотреть",
  anime: "Пересмотреть",
  cartoon: "Пересмотреть",
  game: "Переиграть",
  book: "Перечитать",
  playlist: "Пересмотреть",
  audiobook: "Переслушать",
};

export const STATUS_TONES: Readonly<Record<TrackStatus, string>> = {
  planned: "bg-info/15 text-info",
  in_progress: "bg-warning/15 text-warning",
  completed: "bg-success/15 text-success",
  dropped: "bg-faint/15 text-muted",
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

/** Подпись сортировки во вкладке: автор называется так же, как в топе и карточке */
export function sortLabel(key: SortKey, shelf: TrackerShelf): string {
  return key === "creator" ? shelf.creatorSort : SORT_OPTIONS[key].label;
}

/** Шкала оценки совпадает с Rating в services/tracker/schema/item.py */
export const MAX_RATING = 10;

/** Полка, на которой лежит позиция этого вида */
export function shelfOf(kind: TitleKind): TrackerShelf {
  return SHELVES[SHELF_IDS.find((id) => SHELVES[id].kinds.includes(kind)) ?? DEFAULT_SHELF];
}

export function isShelfId(value: string | undefined): value is ShelfId {
  return SHELF_IDS.some((id) => id === value);
}

export function isStatusFilter(value: string | null): value is StatusFilter {
  return STATUS_FILTERS.some((status) => status === value);
}

export function isSortKey(value: string | null): value is SortKey {
  return value !== null && value in SORT_OPTIONS;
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
  if (kind === "audiobook") {
    return `${season ? `том ${season} · ` : ""}глава ${progress}${of}`;
  }
  if (kind === "playlist") {
    const left = total && total > progress ? ` · осталось ${total - progress}` : "";
    return `ролик ${progress}${of}${left}`;
  }
  const seasonText = season ? `С${season} · ` : "";
  return `${seasonText}серия ${progress}${of}`;
}

/** Подпись файлового поля в виде кнопки с пунктирной рамкой: кадры и файлы позиции */
export const DASHED_UPLOAD = buttonClassName({
  variant: "ghost",
  className: "w-fit cursor-pointer border border-dashed border-line",
});
