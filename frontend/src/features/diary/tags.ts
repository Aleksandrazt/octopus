/** Ограничения тегов совпадают с Tags в services/diary/schema/entry.py */
export const MAX_TAGS = 20;
export const MAX_TAG_LENGTH = 50;

/** Приводит тег к виду, в котором его хранит сервис: без пробелов по краям, в нижнем регистре */
export function normalizeTag(value: string): string {
  return value.trim().toLowerCase().slice(0, MAX_TAG_LENGTH);
}

/** Добавляет теги из строки «море, кот» к списку без повторов и сверх лимита */
export function addTags(current: ReadonlyArray<string>, input: string): string[] {
  const added = input.split(",").map(normalizeTag).filter(Boolean);
  return [...new Set([...current, ...added])].slice(0, MAX_TAGS);
}
