import { format, parseISO } from "date-fns";
import { ru } from "date-fns/locale/ru";

import type { WishPriority, WishSort, WishStatus } from "./api";

/** Подписи и цвета приоритетов: от важного к неважному */
export const PRIORITY_VIEWS: Readonly<
  Record<WishPriority, { readonly label: string; readonly tone: string }>
> = {
  high: { label: "Высокий", tone: "bg-rose-500" },
  medium: { label: "Средний", tone: "bg-amber-400" },
  low: { label: "Низкий", tone: "bg-sky-400" },
};

export const PRIORITY_ORDER: ReadonlyArray<WishPriority> = ["high", "medium", "low"];

export const STATUS_LABELS: Readonly<Record<WishStatus, string>> = {
  planned: "Хочу",
  in_progress: "Присматриваюсь",
  purchased: "Куплено",
  cancelled: "Отменено",
};

/** Вкладки списка: «Хочу» объединяет запланированное и то, к чему уже присматриваюсь */
export const STATUS_TABS = {
  wanted: { label: "Хочу купить", statuses: ["planned", "in_progress"] },
  purchased: { label: "Куплено", statuses: ["purchased"] },
  cancelled: { label: "Отменено", statuses: ["cancelled"] },
  all: { label: "Все", statuses: [] },
} as const satisfies Record<string, { label: string; statuses: ReadonlyArray<WishStatus> }>;

export type StatusTab = keyof typeof STATUS_TABS;
export const DEFAULT_TAB: StatusTab = "wanted";

/** Варианты сортировки списка; без цены позиции считаются самыми дешёвыми, как в сервисе */
export const SORT_OPTIONS = {
  priority: { label: "Сначала важные", sort: { field: "priority", direction: "desc" } },
  cheap: { label: "Сначала дешёвые", sort: { field: "price", direction: "asc" } },
  expensive: { label: "Сначала дорогие", sort: { field: "price", direction: "desc" } },
  category: { label: "По категориям", sort: { field: "category", direction: "asc" } },
  title: { label: "По названию", sort: { field: "title", direction: "asc" } },
  newest: { label: "Новые сверху", sort: { field: "created_at", direction: "desc" } },
} as const satisfies Record<string, { label: string; sort: WishSort }>;

export type SortKey = keyof typeof SORT_OPTIONS;
export const DEFAULT_SORT: SortKey = "priority";

export const CURRENCIES = ["RUB", "USD", "EUR", "CNY", "KZT"] as const;
export const DEFAULT_CURRENCY = "RUB";

export function isStatusTab(value: string | null): value is StatusTab {
  return value !== null && value in STATUS_TABS;
}

export function isSortKey(value: string | null): value is SortKey {
  return value !== null && value in SORT_OPTIONS;
}

export function isPriority(value: string): value is WishPriority {
  return value in PRIORITY_VIEWS;
}

/** «45 000 ₽», «500,50 $»; неизвестный код валюты показываем как есть */
/** Цена с валютой: копейки показываются двумя цифрами, а целая цена — без них */
export function formatMoney(amount: string, currency: string): string {
  const value = Number(amount);
  const fraction = Number.isInteger(value) ? 0 : 2;
  try {
    return new Intl.NumberFormat("ru-RU", {
      style: "currency",
      currency,
      maximumFractionDigits: fraction,
      minimumFractionDigits: fraction,
    }).format(value);
  } catch {
    return `${amount} ${currency}`;
  }
}

/** Домен ссылки для подписи: «ozon.ru» вместо полного адреса */
export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** «20 ноября 2026» из даты YYYY-MM-DD */
export function formatDate(value: string): string {
  return format(parseISO(value), "d MMMM yyyy", { locale: ru });
}
