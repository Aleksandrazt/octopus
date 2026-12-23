import { useState } from "react";
import { Link } from "react-router";

import { CollapseAllButton, Collapsible } from "@/components/ui";
import { entryLink } from "@/lib/diaryEntryLink";
import { formatShortDay } from "@/lib/dates";

import type { Entry, Template } from "./api";
import { EntryValues } from "./EntryValues";
import { MediaPreview } from "./MediaPreview";
import { filledFields, formatValue, savedRowGroups } from "./templates";

/** Сколько миниатюр записи показывать в истории */
const THUMBNAILS = 4;

interface HistoryProps {
  readonly template: Template;
  /** Записи от старых к новым */
  readonly entries: ReadonlyArray<Entry>;
  readonly open: boolean;
  readonly onToggle: () => void;
}

/**
 * История записей шаблона, новые первыми. Поле-список, например упражнения тренировки,
 * не помещается в ячейку, поэтому такие записи идут сворачиваемыми днями, остальные —
 * строками одной таблицы
 */
export function ProgressHistory({ template, entries, open, onToggle }: HistoryProps) {
  const newest = [...entries].reverse();
  const byDays = template.fields.some(({ kind }) => kind === "list");
  // Хранится только выбор пользователя. По умолчанию открыта последняя запись: к ней
  // возвращаются чаще всего, а список из кэша может ещё не знать о самой новой
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(new Map());
  const isOpen = (id: string) => chosen.get(id) ?? id === newest[0]?.id;
  const toggleDay = (id: string) => setChosen(new Map(chosen).set(id, !isOpen(id)));
  const setAll = (value: boolean) => setChosen(new Map(newest.map(({ id }) => [id, value])));

  return (
    <Collapsible
      title="История записей"
      titleClassName="text-lg font-semibold"
      summary={`записей: ${entries.length}`}
      open={open}
      onToggle={onToggle}
      actions={
        byDays && open ? (
          <CollapseAllButton
            subject="все дни"
            allOpen={newest.every(({ id }) => isOpen(id))}
            onCollapse={() => setAll(false)}
            onExpand={() => setAll(true)}
          />
        ) : null
      }
    >
      {byDays ? (
        <div className="flex flex-col gap-2">
          {newest.map((entry) => (
            <HistoryDay
              key={entry.id}
              template={template}
              entry={entry}
              open={isOpen(entry.id)}
              onToggle={() => toggleDay(entry.id)}
            />
          ))}
        </div>
      ) : (
        <HistoryTable template={template} entries={newest} />
      )}
    </Collapsible>
  );
}

/** Что было в записи, одной строкой: «Упражнения: 5 · Ноги, Пресс» */
function daySummary(template: Template, entry: Entry): string {
  return template.fields
    .flatMap((field) => {
      const rows = entry.values[field.id];
      if (!Array.isArray(rows) || !rows.length) {
        return [];
      }
      const groups = savedRowGroups(field, rows).filter(({ name }) => name);
      return [`${field.label}: ${rows.length}`, groups.map(({ name }) => name).join(", ")];
    })
    .filter(Boolean)
    .join(" · ");
}

/** Запись одного дня: дата и краткий итог, а в открытом виде — таблицы значений и фото */
function HistoryDay({
  template,
  entry,
  open,
  onToggle,
}: {
  readonly template: Template;
  readonly entry: Entry;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <Collapsible
      as="article"
      level={3}
      title={formatShortDay(entry.date)}
      titleClassName="text-sm"
      summary={daySummary(template, entry)}
      open={open}
      onToggle={onToggle}
      actions={
        <Link to={entryLink(entry)} className="text-xs text-section-diary hover:underline">
          Открыть запись
        </Link>
      }
      className="rounded-xl border border-line bg-panel p-3"
    >
      <div className="flex flex-col gap-3">
        <EntryValues values={filledFields(template, entry.values)} />
        <Thumbnails entry={entry} />
      </div>
    </Collapsible>
  );
}

/** Записи по датам: значения полей и миниатюры фото для сравнения «было — стало» */
function HistoryTable({
  template,
  entries,
}: {
  readonly template: Template;
  readonly entries: ReadonlyArray<Entry>;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-line">
      <table className="w-full text-sm">
        <caption className="sr-only">История записей «{template.name}»</caption>
        <thead className="bg-raised/60 text-left text-xs text-muted">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Дата
            </th>
            {template.fields.map((field) => (
              <th key={field.id} scope="col" className="px-3 py-2 font-medium whitespace-nowrap">
                {field.label}
              </th>
            ))}
            <th scope="col" className="px-3 py-2 font-medium">
              Фото
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.id} className="border-t border-line align-top">
              <td className="px-3 py-2 whitespace-nowrap">
                <Link to={entryLink(entry)} className="text-section-diary hover:underline">
                  {formatShortDay(entry.date)}
                </Link>
              </td>
              {template.fields.map((field) => {
                const value = entry.values[field.id];
                return (
                  <td key={field.id} className="px-3 py-2 tabular-nums">
                    {value === undefined ? (
                      <span className="text-faint">—</span>
                    ) : (
                      formatValue(field, value)
                    )}
                  </td>
                );
              })}
              <td className="px-3 py-2">
                <Thumbnails entry={entry} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Первые фото записи: каждое открывает запись на этом фото */
function Thumbnails({ entry }: { readonly entry: Entry }) {
  if (!entry.photos.length) {
    return null;
  }
  return (
    <span className="flex gap-1">
      {entry.photos.slice(0, THUMBNAILS).map((photo) => (
        <Link
          key={photo.id}
          to={entryLink(entry, photo.id)}
          className="block size-12 overflow-hidden rounded-md"
        >
          <MediaPreview
            media={photo}
            alt={photo.caption ?? `Фото ${formatShortDay(entry.date)}`}
            className="size-full"
          />
        </Link>
      ))}
      {entry.photos.length > THUMBNAILS ? (
        <span className="self-center text-xs text-muted">+{entry.photos.length - THUMBNAILS}</span>
      ) : null}
    </span>
  );
}
