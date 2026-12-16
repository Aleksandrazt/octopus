import type { ReactNode } from "react";

import { type BbElement, type BbNode, parseBbCode } from "./bbcode";

/** Ссылку открываем только для http, https и mailto */
function safeHref(value: string): string | null {
  return /^(https?:|mailto:)/iu.test(value.trim()) ? value.trim() : null;
}

function plainText(nodes: ReadonlyArray<BbNode>): string {
  return nodes.map((node) => (typeof node === "string" ? node : plainText(node.children))).join("");
}

type Renderer = (element: BbElement, children: ReactNode, key: number) => ReactNode;

const LINK = "text-accent underline-offset-2 hover:underline";

function renderLink(element: BbElement, children: ReactNode, key: number): ReactNode {
  const href = safeHref(element.arg ?? plainText(element.children));
  if (!href) return <span key={key}>{children}</span>;
  return (
    <a key={key} href={href} target="_blank" rel="noreferrer" className={LINK}>
      {children}
    </a>
  );
}

const cell = "border border-line px-2 py-1 align-top text-left";

/** Как показать каждый тег; оформляющие теги без записи просто отдают содержимое */
const RENDERERS: Readonly<Record<string, Renderer>> = {
  b: (_, children, key) => <strong key={key}>{children}</strong>,
  i: (_, children, key) => <em key={key}>{children}</em>,
  u: (_, children, key) => <u key={key}>{children}</u>,
  s: (_, children, key) => <s key={key}>{children}</s>,
  url: renderLink,
  img: renderLink,
  list: (element, children, key) =>
    element.arg === "1" ? (
      <ol key={key} className="my-1 list-decimal pl-5">
        {children}
      </ol>
    ) : (
      <ul key={key} className="my-1 list-disc pl-5">
        {children}
      </ul>
    ),
  "*": (_, children, key) => <li key={key}>{children}</li>,
  quote: (_, children, key) => (
    <blockquote key={key} className="my-1 border-l-2 border-line pl-3 text-muted">
      {children}
    </blockquote>
  ),
  code: (element, _, key) => (
    <pre key={key} className="my-1 overflow-x-auto rounded-md bg-canvas p-2 font-mono text-xs">
      {plainText(element.children)}
    </pre>
  ),
  user: (_, children, key) => (
    <span key={key} className="font-medium text-accent">
      @{children}
    </span>
  ),
  table: (_, children, key) => (
    <table key={key} className="my-1 border-collapse text-xs">
      <tbody>{children}</tbody>
    </table>
  ),
  tr: (_, children, key) => <tr key={key}>{children}</tr>,
  td: (_, children, key) => (
    <td key={key} className={cell}>
      {children}
    </td>
  ),
  th: (_, children, key) => (
    <th key={key} className={cell}>
      {children}
    </th>
  ),
  disk: (_, __, key) => (
    <span key={key} className="text-faint">
      [вложение]
    </span>
  ),
  br: (_, __, key) => <br key={key} />,
};

function renderNodes(nodes: ReadonlyArray<BbNode>): ReactNode[] {
  return nodes.map((node, index) => {
    if (typeof node === "string") return node;
    const children = renderNodes(node.children);
    const render = RENDERERS[node.tag];
    return render ? render(node, children, index) : <span key={index}>{children}</span>;
  });
}

interface BbTextProps {
  readonly text: string;
  readonly className?: string;
}

/** Текст задачи или комментария Битрикс24 с безопасной разметкой BBCode */
export function BbText({ text, className }: BbTextProps) {
  return (
    <div className={className ?? "text-sm break-words whitespace-pre-wrap"}>
      {renderNodes(parseBbCode(text))}
    </div>
  );
}
