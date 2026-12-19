/**
 * Порядок картинок как у place() в services/common/db/ordering.py: элемент встаёт
 * на индекс, остальные сдвигаются и нумеруются подряд с нуля
 */
export function placed<T extends { readonly position: number }>(
  items: ReadonlyArray<T>,
  item: T,
  index: number,
): T[] {
  const rest = items.filter((other) => other !== item);
  rest.splice(Math.max(0, Math.min(index, rest.length)), 0, item);
  return rest.map((other, position) => ({ ...other, position }));
}
