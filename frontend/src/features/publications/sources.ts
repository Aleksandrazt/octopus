import type { SourceKind } from "./api";

/** Источник публикации: откуда она создана и где его открыть */
export interface PublicationSource {
  readonly kind: SourceKind;
  /** Адрес источника в приложении; у своей заготовки его нет */
  readonly href: string | null;
}

/** Заголовки групп и отбора по источнику */
export const SOURCE_LABELS: Readonly<Record<SourceKind, string>> = {
  tracker: "Из трекера",
  notes: "Из заметок",
  none: "Свои",
};

/** Подпись ссылки на источник на странице публикации */
export const SOURCE_LINK_LABELS: Readonly<Record<Exclude<SourceKind, "none">, string>> = {
  tracker: "Открыть в трекере",
  notes: "Открыть заметку",
};

/**
 * Адрес источника по его UUID; ключи источников задают Tracker и Notes в
 * services/tracker/publication_sync.py и services/notes/post_draft.py
 */
const SOURCE_LINKS: Readonly<Record<Exclude<SourceKind, "none">, (id: string) => string>> = {
  tracker: (id) => `/tracker?item=${encodeURIComponent(id)}`,
  notes: (id) => `/notes?note=${encodeURIComponent(id)}`,
};

const OWN: PublicationSource = { kind: "none", href: null };

function isLinkedKind(value: string): value is Exclude<SourceKind, "none"> {
  return Object.hasOwn(SOURCE_LINKS, value);
}

/** Разобрать ключ источника «tracker:<id>» или «notes:<id>»; неизвестный ключ — своя публикация */
export function publicationSource(sourceKey: string | null): PublicationSource {
  if (!sourceKey) {
    return OWN;
  }
  const separator = sourceKey.indexOf(":");
  const kind = sourceKey.slice(0, separator);
  const id = sourceKey.slice(separator + 1);
  return separator > 0 && id && isLinkedKind(kind) ? { kind, href: SOURCE_LINKS[kind](id) } : OWN;
}
