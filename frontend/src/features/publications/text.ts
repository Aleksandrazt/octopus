import { diffWords as diffWordTokens } from "diff";

/** Ограничения Telegram: сообщение и подпись к фото или альбому */
export const TELEGRAM_MESSAGE_LIMIT = 4096;
export const TELEGRAM_CAPTION_LIMIT = 1024;

/** Блочные теги редактора: после них в обычном тексте начинается новая строка */
const BLOCK_TAGS = new Set(["P", "H1", "H2", "H3", "LI", "BLOCKQUOTE", "PRE", "DIV"]);

/**
 * Текст публикации без HTML: абзацы и пункты списков разделены переводом строки.
 * Нужен для счётчика символов, превью в списке и сравнения версий
 */
export function htmlToPlain(html: string): string {
  if (!html) {
    return "";
  }
  const doc = new DOMParser().parseFromString(html, "text/html");
  const lines: string[] = [];
  let current = "";
  const flush = () => {
    lines.push(current);
    current = "";
  };
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      current += node.textContent ?? "";
      return;
    }
    if (!(node instanceof Element)) {
      return;
    }
    if (node.tagName === "BR") {
      flush();
      return;
    }
    const block = BLOCK_TAGS.has(node.tagName);
    if (block && current) {
      flush();
    }
    node.childNodes.forEach(walk);
    if (block && current) {
      flush();
    }
  };
  doc.body.childNodes.forEach(walk);
  if (current) {
    flush();
  }
  return lines.join("\n").trim();
}

export interface DiffPart {
  readonly value: string;
  readonly kind: "same" | "added" | "removed";
}

/** Без сегментатора jsdiff считает словами только латиницу и режет русский текст по буквам */
const WORDS = new Intl.Segmenter("ru", { granularity: "word" });

/** Пословное сравнение двух текстов: что убрано из старого и добавлено в новом */
export function diffWords(before: string, after: string): DiffPart[] {
  return diffWordTokens(before, after, { intlSegmenter: WORDS }).map((part) => ({
    value: part.value,
    kind: part.added ? "added" : part.removed ? "removed" : "same",
  }));
}
