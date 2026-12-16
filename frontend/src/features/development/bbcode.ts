/** Узел разобранного BBCode: текст или тег с аргументом и детьми */
export type BbNode = string | BbElement;

export interface BbElement {
  readonly tag: string;
  readonly arg: string | null;
  readonly children: BbNode[];
}

/** Теги, которые понимает разбор; остальное в квадратных скобках остаётся текстом */
const PAIRED_TAGS = new Set([
  "b",
  "i",
  "u",
  "s",
  "url",
  "list",
  "*",
  "quote",
  "code",
  "user",
  "p",
  "img",
  "table",
  "tr",
  "td",
  "th",
  "color",
  "size",
  "font",
  "left",
  "center",
  "right",
  "justify",
]);
/** Одиночные теги без закрывающей пары */
const SINGLE_TAGS = new Set(["disk", "br"]);
const TAG_PATTERN = /\[(\/?)([a-z*]+)(?:=([^\]]*))?[^\]]*\]/giu;

interface MutableElement extends BbElement {
  readonly children: BbNode[];
}

/** Разбирает BBCode Битрикс24 в дерево; незакрытые теги закрываются в конце текста */
export function parseBbCode(source: string): BbNode[] {
  const root: MutableElement = { tag: "", arg: null, children: [] };
  const stack: MutableElement[] = [root];
  const top = () => stack[stack.length - 1] as MutableElement;
  let cursor = 0;
  for (const match of source.matchAll(TAG_PATTERN)) {
    const [raw, slash, name = "", arg] = match;
    const tag = name.toLowerCase();
    const insideCode = top().tag === "code";
    if (insideCode && !(slash && tag === "code")) continue;
    if (!PAIRED_TAGS.has(tag) && !SINGLE_TAGS.has(tag)) continue;
    pushText(top(), source.slice(cursor, match.index));
    cursor = match.index + raw.length;
    if (SINGLE_TAGS.has(tag)) {
      if (!slash) top().children.push({ tag, arg: arg ?? null, children: [] });
    } else if (slash) {
      closeTag(stack, tag, raw);
    } else {
      openTag(stack, tag, arg ?? null);
    }
  }
  pushText(top(), source.slice(cursor));
  return root.children;
}

function pushText(parent: MutableElement, text: string) {
  if (text) parent.children.push(text);
}

function openTag(stack: MutableElement[], tag: string, arg: string | null) {
  // Пункт списка закрывает предыдущий пункт того же списка
  if (tag === "*" && stack[stack.length - 1]?.tag === "*") stack.pop();
  const element: MutableElement = { tag, arg, children: [] };
  (stack[stack.length - 1] as MutableElement).children.push(element);
  stack.push(element);
}

function closeTag(stack: MutableElement[], tag: string, raw: string) {
  const index = stack.findLastIndex((element) => element.tag === tag);
  if (index <= 0) {
    pushText(stack[stack.length - 1] as MutableElement, raw);
    return;
  }
  stack.length = index;
}
