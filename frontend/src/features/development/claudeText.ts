/** Перевод строки Windows или старого Mac */
const FOREIGN_LINE_BREAK = /\r\n?/gu;
/** Управляющие символы, кроме перевода строки и табуляции */
const CONTROL_CHARS = /(?![\n\t])\p{Cc}/gu;
/**
 * Невидимые символы из копирования с сайтов: мягкий перенос, нулевые пробелы, метки
 * направления и BOM. Соединители U+200C и U+200D остаются: на них держатся составные эмодзи.
 */
const INVISIBLE_CHARS =
  /[\u{AD}\u{200B}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2060}\u{2066}-\u{2069}\u{FEFF}]/gu;
const NO_BREAK_SPACES = /[\u{A0}\u{202F}]/gu;
/**
 * «Собачка» в начале слова: Claude Code принимает её за ссылку на файл. Адреса почты и ссылки
 * вида https://site/@name не совпадают: в них перед ней стоит не пробел и не открывающий знак.
 */
const MENTION_SIGN = /(?<=^|[\s([{<>"'«“„*~])@+(?=\S)/gu;

/** Код Markdown: блок, в том числе внутри цитаты или пункта списка, либо вставка в строке */
const CODE = /(^[>\- ]*```[\s\S]*?^[> ]*```$|`[^`\n]+`)/mu;

/** Убирает «собачек» вне кода: в нём это декораторы и имена пакетов */
function stripMentionSigns(text: string): string {
  // Разделитель с группой попадает в результат: код стоит на нечётных местах
  return text
    .split(CODE)
    .map((part, index) => (index % 2 ? part : part.replace(MENTION_SIGN, "")))
    .join("");
}

/** Убирает из текста задачи символы, которые Claude Code понимает как служебные */
export function cleanForClaude(text: string): string {
  const visible = text
    .replace(FOREIGN_LINE_BREAK, "\n")
    .replace(CONTROL_CHARS, "")
    .replace(INVISIBLE_CHARS, "")
    .replace(NO_BREAK_SPACES, " ");
  return stripMentionSigns(visible);
}
