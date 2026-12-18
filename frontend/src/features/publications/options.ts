import type { PublicationKind, PublicationStatus, VersionSource } from "./api";

/** Виды публикаций: по форме похожи, по смыслу разные, поэтому списки раздельные */
export const KIND_LABELS: Readonly<Record<PublicationKind, string>> = {
  post: "Посты для канала",
  fiction: "Художественное",
};

export const DEFAULT_KIND: PublicationKind = "post";

export function isPublicationKind(value: string | null): value is PublicationKind {
  return value !== null && Object.hasOwn(KIND_LABELS, value);
}

export const STATUS_LABELS: Readonly<Record<PublicationStatus, string>> = {
  draft: "Заготовка",
  in_progress: "В работе",
  published: "Выложено",
};

export const STATUS_TONES: Readonly<Record<PublicationStatus, string>> = {
  draft: "bg-slate-500/20 text-slate-200",
  in_progress: "bg-amber-500/20 text-amber-200",
  published: "bg-emerald-500/20 text-emerald-200",
};

/** Вкладки списка: незаконченное вместе, выложенное отдельно */
export const LIST_TABS = {
  active: { label: "В процессе", statuses: ["draft", "in_progress"] },
  draft: { label: "Заготовки", statuses: ["draft"] },
  in_progress: { label: "В работе", statuses: ["in_progress"] },
  published: { label: "Выложено", statuses: ["published"] },
} as const satisfies Record<string, { label: string; statuses: ReadonlyArray<PublicationStatus> }>;

export type ListTab = keyof typeof LIST_TABS;
export const DEFAULT_TAB: ListTab = "active";

export function isListTab(value: string | null): value is ListTab {
  return value !== null && Object.hasOwn(LIST_TABS, value);
}

export const VERSION_LABELS: Readonly<Record<VersionSource, string>> = {
  author: "Авторский текст",
  proofreading: "Вычитка",
};

const DATE_TIME = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatDateTime(value: Date): string {
  return DATE_TIME.format(value);
}

/** Дата в формате YYYY-MM-DD по местному времени: для полей даты и ссылок на дневник */
export function localIsoDate(value: Date): string {
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${value.getFullYear()}-${month}-${day}`;
}
