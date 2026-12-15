import { Activity, Pencil } from "lucide-react";
import { Link } from "react-router";

import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

import type { Entry, FieldValue, Template, TemplateField } from "./api";
import { MediaCarousel } from "./MediaCarousel";
import { Quote } from "./Quote";
import { filledFields, formatScalar, formatValue, quoteOf, titleFieldIds } from "./templates";

/**
 * Запись для чтения: тип, заголовок, значения полей шаблона, текст и карусель
 * фото и видео с подписями и тегами
 */
export function EntryView({
  entry,
  template,
  onEdit,
}: {
  readonly entry: Entry;
  /** Шаблон особой записи; пока шаблоны грузятся, запись показывается без значений */
  readonly template: Template | undefined;
  readonly onEdit: () => void;
}) {
  const quote = template ? quoteOf(template, entry) : null;
  // У цитаты текстовые поля уже стоят в подписи под ней
  // Значения, которые уже стоят в заголовке или в подписи цитаты, не повторяются
  const inTitle = template ? titleFieldIds(template) : new Set<string>();
  const values = (template ? filledFields(template, entry.values) : []).filter(
    ({ field }) => !(quote && field.kind === "text") && !inTitle.has(field.id),
  );
  const scalars = values.filter(({ field }) => field.kind !== "list");
  const lists = values.filter(({ field }) => field.kind === "list");
  const empty = !entry.title && !entry.text && !values.length && !entry.photos.length;

  return (
    <article
      aria-label={entry.title ?? "Запись"}
      className="flex flex-col gap-4 rounded-xl border border-line bg-panel p-4"
    >
      <header className="flex items-start gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          {template ? (
            <Link
              to={`/diary/progress/${template.id}`}
              className="inline-flex w-fit items-center gap-1 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-xs text-sky-200 hover:bg-sky-500/25"
            >
              <Activity className="size-3" />
              {template.name}
            </Link>
          ) : null}
          {entry.title ? (
            <h2 className="text-xl font-semibold tracking-tight break-words">{entry.title}</h2>
          ) : null}
        </div>
        <Button className="ml-auto shrink-0" onClick={onEdit}>
          <Pencil className="size-4" />
          Изменить
        </Button>
      </header>
      {quote ? <Quote quote={quote} /> : null}
      {scalars.length ? (
        <dl
          aria-label="Значения"
          className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg bg-raised/60 p-3 sm:grid-cols-3"
        >
          {scalars.map(({ field, value }) => (
            // Текст обычно длиннее числа, поэтому занимает всю строку
            <div
              key={field.id}
              className={cn("flex min-w-0 flex-col", field.kind === "text" && "col-span-full")}
            >
              <dt className="text-xs text-muted">{field.label}</dt>
              <dd className="text-base font-medium break-words">{formatValue(field, value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {lists.map(({ field, value }) => (
        <ListTable key={field.id} field={field} value={value} />
      ))}
      {entry.text && !quote ? (
        <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{entry.text}</p>
      ) : null}
      <MediaCarousel media={entry.photos} />
      {empty ? <p className="text-sm text-muted">Пустая запись. Нажми «Изменить».</p> : null}
    </article>
  );
}

/** Строки поля-списка таблицей, например упражнения с подходами, повторами и весом */
function ListTable({
  field,
  value,
}: {
  readonly field: TemplateField;
  readonly value: FieldValue;
}) {
  const columns = field.columns ?? [];
  const rows = Array.isArray(value) ? value : [];
  return (
    <div className="overflow-x-auto rounded-lg bg-raised/60">
      <table className="w-full text-sm">
        <caption className="px-3 pt-2 text-left text-xs text-muted">{field.label}</caption>
        <thead className="text-left text-xs text-faint">
          <tr>
            {columns.map((column) => (
              <th key={column.id} scope="col" className="px-3 py-1.5 font-normal">
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-t border-line/60">
              {columns.map((column) => {
                const cell = row[column.id];
                return (
                  <td key={column.id} className="px-3 py-1.5">
                    {cell === undefined ? (
                      <span className="text-faint">—</span>
                    ) : (
                      formatScalar(column, cell)
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
