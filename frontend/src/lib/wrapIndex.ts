/** Сдвиг по кругу: с последнего элемента «вперёд» ведёт на первый, с первого «назад» — на последний */
export function wrapIndex(index: number, length: number): number {
  return (index + length) % length;
}
