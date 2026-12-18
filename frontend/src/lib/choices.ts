/**
 * Проверка строки по списку допустимых значений, например выбора в <select> или
 * параметра адреса: после проверки строка получает тип значения без приведения через as
 */
export function isOneOf<T extends string>(choices: ReadonlyArray<T>, value: string): value is T {
  return choices.some((choice) => choice === value);
}

/** Ключ есть в объекте: строка из Object.keys или Object.entries получает тип его ключа */
export function hasKey<T extends string>(
  record: Readonly<Partial<Record<T, unknown>>>,
  key: string,
): key is T {
  return Object.hasOwn(record, key);
}

/** Ключи словаря подписей с их типом: Object.keys отдаёт только string */
export function keysOf<T extends string>(record: Readonly<Record<T, unknown>>): T[] {
  return Object.keys(record).filter((key) => hasKey(record, key));
}
