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
  const top = () => topOf(stack);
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

/** Открытый элемент на вершине стека; корень лежит в стеке всегда */
function topOf(stack: ReadonlyArray<MutableElement>): MutableElement {
  const top = stack.at(-1);
  if (!top) {
    throw new Error("Стек разбора BBCode пуст");
  }
  return top;
}

function pushText(parent: MutableElement, text: string) {
  if (text) parent.children.push(text);
}

function openTag(stack: MutableElement[], tag: string, arg: string | null) {
  // Пункт списка закрывает предыдущий пункт того же списка
  if (tag === "*" && stack[stack.length - 1]?.tag === "*") stack.pop();
  const element: MutableElement = { tag, arg, children: [] };
  topOf(stack).children.push(element);
  stack.push(element);
}

function closeTag(stack: MutableElement[], tag: string, raw: string) {
  const index = stack.findLastIndex((element) => element.tag === tag);
  if (index <= 0) {
    pushText(topOf(stack), raw);
    return;
  }
  stack.length = index;
}

type MarkdownRenderer = (element: BbElement, inner: string) => string;

function nodesText(nodes: ReadonlyArray<BbNode>): string {
  return nodes.map((node) => (typeof node === "string" ? node : nodesText(node.children))).join("");
}

const wrap = (mark: string) => (_: BbElement, inner: string) =>
  inner ? `${mark}${inner}${mark}` : "";

/** Как переписать тег в Markdown; теги оформления без пары в Markdown отдают содержимое */
const MARKDOWN_RENDERERS: Readonly<Record<string, MarkdownRenderer>> = {
  b: wrap("**"),
  i: wrap("*"),
  s: wrap("~~"),
  url: (element, inner) => (element.arg ? `[${inner || element.arg}](${element.arg})` : inner),
  img: (element) => `![](${element.arg ?? nodesText(element.children)})`,
  list: (_, inner) => `\n${inner.trimEnd()}\n`,
  "*": (_, inner) => `- ${inner.trim()}\n`,
  quote: (_, inner) => `\n${inner.trim().replace(/^/gmu, "> ")}\n`,
  code: (element) => `\n\`\`\`\n${nodesText(element.children).trim()}\n\`\`\`\n`,
  user: (_, inner) => `@${inner}`,
  disk: () => "[вложение]",
  br: () => "\n",
};

function toMarkdown(nodes: ReadonlyArray<BbNode>): string {
  return nodes
    .map((node) => {
      if (typeof node === "string") return node;
      const inner = toMarkdown(node.children);
      return MARKDOWN_RENDERERS[node.tag]?.(node, inner) ?? inner;
    })
    .join("");
}

/** Переписывает BBCode Битрикс24 в Markdown для передачи текста в чат */
export function bbCodeToMarkdown(source: string): string {
  return toMarkdown(parseBbCode(source))
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}
