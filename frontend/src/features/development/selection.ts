/** Новый набор выбранных: ключ добавлен, если его не было, и убран, если был */
export function toggled(current: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(current);
  if (!next.delete(key)) {
    next.add(key);
  }
  return next;
}
