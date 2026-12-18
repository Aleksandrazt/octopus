import { Flag, Lightbulb, type LucideIcon, NotebookPen } from "lucide-react";

import type { GoalStatus, Horizon, Note, NoteKind, Step } from "./api";

interface KindView {
  readonly label: string;
  /** Подпись фильтра во множественном числе */
  readonly plural: string;
  readonly icon: LucideIcon;
}

export const KIND_VIEWS: Record<NoteKind, KindView> = {
  note: { label: "Заметка", plural: "Заметки", icon: NotebookPen },
  idea: { label: "Идея", plural: "Идеи", icon: Lightbulb },
  goal: { label: "Цель", plural: "Цели", icon: Flag },
};

export const GOAL_STATUS_LABELS: Record<GoalStatus, string> = {
  active: "В работе",
  paused: "На паузе",
  done: "Достигнута",
};

export const HORIZON_LABELS: Record<Horizon, string> = {
  month: "На месяц",
  quarter: "На квартал",
  year: "На год",
  someday: "Когда-нибудь",
};

/**
 * Кнопка, которая на компьютере появляется при наведении или фокусе, а на телефоне и
 * планшете без мыши видна всегда: наводить там нечем. Тот же приём, что в «Дневнике»
 */
export const REVEAL_ON_HOVER =
  "md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100 md:focus:opacity-100";

/** Те же ограничения, что у Tag и Tags в services/notes/schema/note.py */
export const TAG_LENGTH = 50;
export const MAX_TAGS = 20;
/** Длина текста записи, как BODY_LENGTH в services/notes/models/note.py */
export const BODY_LENGTH = 100_000;

/** Теги без повторов, не длиннее поля тега и не больше, чем принимает сервис */
function acceptedTags(tags: ReadonlyArray<string>): string[] {
  return [...new Set(tags.filter((tag) => tag.length <= TAG_LENGTH))].slice(0, MAX_TAGS);
}

/**
 * Теги из #слов текста, как у бота: в нижнем регистре, без повторов. Решётка внутри
 * слова (a#b) и двойная решётка тегом не считаются. Слишком длинное #слово остаётся
 * просто текстом, чтобы запись всё равно сохранилась
 */
const HASHTAG = /(?<![\p{L}\p{N}_#])#([\p{L}\p{N}_][\p{L}\p{N}_-]*)/gu;

export function hashtags(text: string): string[] {
  return acceptedTags([...text.matchAll(HASHTAG)].map(([, tag = ""]) => tag.toLowerCase()));
}

/** Теги из строки поля «Теги»: через запятую или пробел, решётка в начале не нужна */
export function parseTags(text: string): string[] {
  return acceptedTags(
    text
      .split(/[\s,]+/)
      .map((tag) => tag.replace(/^#+/, "").toLowerCase())
      .filter(Boolean),
  );
}

/** #теги в конце строки: «Пробежать полумарафон #спорт #2027» */
const TRAILING_HASHTAGS = /(?:\s+#[\p{L}\p{N}_-]+)+\s*$/u;
/** Строка из одних #тегов: «#идея #пост» */
const ONLY_HASHTAGS = /^(?:#[\p{L}\p{N}_-]+\s*)+$/u;

/**
 * Строка без #тегов в конце, как services/common/hashtags.py: теги и так видны отдельно.
 * Теги внутри фразы и строка только из тегов остаются
 */
export function withoutTrailingHashtags(line: string): string {
  const stripped = line.replace(TRAILING_HASHTAGS, "");
  return ONLY_HASHTAGS.test(stripped) ? line : stripped;
}

/** Заголовок записи или первая непустая строка текста без #тегов в конце, как в сервисе */
export function noteHeading(note: Pick<Note, "title" | "body">): string {
  if (note.title !== null) {
    return note.title;
  }
  const first =
    note.body
      .split("\n")
      .find((line) => line.trim())
      ?.trim() ?? "";
  return withoutTrailingHashtags(first);
}

/** Текст под заголовком в карточке: без строки, ставшей заголовком */
export function noteSnippet(note: Pick<Note, "title" | "body">): string {
  const body = note.body.trim();
  if (note.title !== null) {
    return body;
  }
  const [, ...rest] = body.split("\n");
  return rest.join("\n").trim();
}

/** Сколько шагов сделано из скольких, например «1/3»; без шагов — null */
export function stepsProgress(steps: ReadonlyArray<Step>): string | null {
  return steps.length ? `${steps.filter((step) => step.done).length}/${steps.length}` : null;
}

/** Тип данных перетаскивания записи на папку */
export const NOTE_DRAG_TYPE = "application/x-octopus-note";
