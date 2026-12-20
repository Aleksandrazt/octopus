/** Сколько подсказок показывать: дальше проще уточнить ввод */
export const SUGGESTION_LIMIT = 8;

/** Строка для сравнения без регистра и разницы между «е» и «ё»; длина не меняется */
export function fold(value: string): string {
  return value.toLocaleLowerCase("ru").replaceAll("ё", "е");
}

/** Введённое для поиска: ещё и без пробелов по краям */
export function needleOf(query: string): string {
  return fold(query.trim());
}

/**
 * Подсказки, в которых введённое встречается в любом месте, а не только в начале:
 * «ков» находит и «Тарковский», и «Михалков». Сначала те, что начинаются с ввода,
 * дальше в исходном порядке. Пустой ввод отдаёт первые варианты как есть
 */
export function matchSuggestions(
  query: string,
  options: ReadonlyArray<string>,
  limit = SUGGESTION_LIMIT,
): string[] {
  const needle = needleOf(query);
  const found = options
    .map((option) => ({ option, at: fold(option).indexOf(needle) }))
    // Уже введённое целиком не подсказываем
    .filter(({ option, at }) => at >= 0 && fold(option.trim()) !== needle);
  const ranked = [...found.filter(({ at }) => at <= 0), ...found.filter(({ at }) => at > 0)];
  return ranked.slice(0, limit).map(({ option }) => option);
}
