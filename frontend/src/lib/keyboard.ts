/** Поля, где клавиши набирают текст; ползунок и флажок текст не набирают */
const TEXT_FIELDS =
  'textarea, select, [contenteditable="true"], input:not([type="range"], [type="checkbox"], [type="radio"])';

/** Набирает ли пользователь текст: тогда клавиши принадлежат полю, а не странице */
export function isTyping(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(TEXT_FIELDS) !== null;
}
