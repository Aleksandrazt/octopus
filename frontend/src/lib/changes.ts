function sameValue(a: unknown, b: unknown): boolean {
  return Array.isArray(a) && Array.isArray(b) ? a.join("\n") === b.join("\n") : a === b;
}

/**
 * Поля, которые пользователь поменял. Остальные не отправляются: их прежние значения
 * могли устареть и перезаписали бы более свежие на сервере, а неизменённый статус сервис
 * счёл бы переходом и заменил даты
 */
export function changedFields<T extends object>(initial: T, draft: T): Partial<T> {
  const before = new Map<string, unknown>(Object.entries(initial));
  return Object.fromEntries(
    Object.entries(draft).filter(([key, value]) => !sameValue(before.get(key), value)),
  ) as Partial<T>;
}
