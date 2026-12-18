/** Ограничения тегов, как Tag в services/common/schemas/tags.py и Tags у заметок и музея */
const TAG_LENGTH = 50;
export const MAX_TAGS = 20;

/** Теги без повторов, не длиннее поля тега и не больше, чем принимает сервис */
export function acceptedTags(tags: ReadonlyArray<string>): string[] {
  return [...new Set(tags.filter((tag) => tag.length <= TAG_LENGTH))].slice(0, MAX_TAGS);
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
