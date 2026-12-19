import { formatShortDay, toIsoDate } from "@/lib/dates";

import type { TrackedItem } from "./api";

/** Сколько последних знаков идентификатора ссылки показывать как примету */
const LINK_ID_TAIL = 5;
/** Параметры ссылки, которые называют саму подборку или ролик: list у плейлиста, v у ролика */
const LINK_ID_PARAMS = ["list", "v"] as const;

type Comparable = Pick<TrackedItem, "title" | "creator" | "url">;

/** Ключ названия для сравнения: без регистра, лишних пробелов и различия «е» и «ё» */
export function titleKey(title: string): string {
  return title.trim().replace(/\s+/g, " ").toLocaleLowerCase("ru").replaceAll("ё", "е");
}

/** Ключи названий, которые встречаются в списке больше одного раза */
export function repeatedTitles(items: ReadonlyArray<Pick<TrackedItem, "title">>): Set<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { title } of items) {
    const key = titleKey(title);
    (seen.has(key) ? repeated : seen).add(key);
  }
  return repeated;
}

function parseLink(url: string | null): URL | null {
  if (!url) {
    return null;
  }
  try {
    return new URL(url.trim());
  } catch {
    return null;
  }
}

/** Что называет ссылка: подборку, ролик или последний кусок пути */
function linkId(link: URL): string | null {
  const fromParams = LINK_ID_PARAMS.map((name) => link.searchParams.get(name)).find(Boolean);
  return fromParams ?? link.pathname.split("/").filter(Boolean).at(-1) ?? null;
}

function linkHost(link: URL): string {
  return link.hostname.replace(/^www\./, "");
}

/**
 * Короткая примета ссылки «youtube.com · …KX6wA»: по ней различаются одноимённые
 * позиции, у которых не указан канал
 */
export function linkHint(url: string | null): string | null {
  const link = parseLink(url);
  if (!link) {
    return null;
  }
  const id = linkId(link);
  return id ? `${linkHost(link)} · …${id.slice(-LINK_ID_TAIL)}` : linkHost(link);
}

/** Ведут ли ссылки на одно и то же: плейлист сравнивается по list, а не по ролику в нём */
export function sameLink(left: string | null, right: string | null): boolean {
  const [a, b] = [parseLink(left), parseLink(right)];
  if (!a || !b) {
    return false;
  }
  return linkHost(a) === linkHost(b) && linkId(a) === linkId(b);
}

/** Могут ли авторы совпадать: не указанный у одной из позиций автор не отличает их */
function mayBeSameCreator(left: string | null, right: string | null): boolean {
  return !left?.trim() || !right?.trim() || titleKey(left) === titleKey(right);
}

/**
 * Уже добавленные позиции, похожие на новую: та же ссылка или то же название у того же
 * канала (автора). Одноимённые позиции разных каналов — не дубль
 */
export function findDuplicates<T extends Comparable>(
  existing: ReadonlyArray<T>,
  draft: Comparable,
): T[] {
  const title = titleKey(draft.title);
  return existing.filter(
    (item) =>
      sameLink(item.url, draft.url) ||
      (titleKey(item.title) === title && mayBeSameCreator(item.creator, draft.creator)),
  );
}

/**
 * Чем позиция отличается от одноимённых: канал (автор), примета ссылки или день, когда
 * её добавили
 */
export function distinction(item: Comparable & Pick<TrackedItem, "createdAt">): string {
  return (
    item.creator?.trim() ||
    linkHint(item.url) ||
    `добавлено ${formatShortDay(toIsoDate(item.createdAt))}`
  );
}
