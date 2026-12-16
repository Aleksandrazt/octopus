/** Строка блока подсказок: искать можно по названию и пометке */
export interface BlockEntry {
  readonly title: string;
  readonly hint: string | null;
}

/** Блок подсказок: «Мои», «Читаю», «Смотрю» и другие */
export interface Block<T extends BlockEntry> {
  readonly key: string;
  readonly title: string;
  readonly items: ReadonlyArray<T>;
}

/** Все блоки подсказок сразу */
export const ALL_GROUPS = "all";
const GROUP_STORAGE_KEY = "planner.suggestionGroup";

/** Текст для сравнения без учёта регистра и разницы «ё» и «е» */
function normalize(text: string): string {
  return text.toLocaleLowerCase("ru").replaceAll("ё", "е").trim();
}

/**
 * Подсказки выбранного блока, в названии или пометке которых есть каждое слово запроса.
 * Блоки без совпадений не возвращаются
 */
export function filterSuggestions<T extends BlockEntry>(
  groups: ReadonlyArray<Block<T>>,
  query: string,
  groupKey: string,
): Block<T>[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  const matches = (text: string) => words.every((word) => normalize(text).includes(word));
  return groups
    .filter((group) => groupKey === ALL_GROUPS || group.key === groupKey)
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => matches(`${item.title} ${item.hint ?? ""}`)),
    }))
    .filter((group) => group.items.length > 0);
}

/** Блок, выбранный в прошлый раз; без доступа к хранилищу — все блоки */
export function storedGroup(): string {
  try {
    return localStorage.getItem(GROUP_STORAGE_KEY) ?? ALL_GROUPS;
  } catch {
    return ALL_GROUPS;
  }
}

export function storeGroup(groupKey: string): void {
  try {
    localStorage.setItem(GROUP_STORAGE_KEY, groupKey);
  } catch {
    // Без доступа к хранилищу выбор живёт до перезагрузки страницы
  }
}
