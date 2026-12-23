import { Fragment } from "react";

import { cn } from "@/lib/cn";

import type { Column, FieldValue, ListRow, TemplateField } from "./api";
import { formatScalar, formatValue, groupColumn, NO_GROUP, savedRowGroups } from "./templates";

interface FilledField {
  readonly field: TemplateField;
  readonly value: FieldValue;
}

/** Значения полей записи: числа и тексты сеткой, поля-списки таблицами */
export function EntryValues({ values }: { readonly values: ReadonlyArray<FilledField> }) {
  const scalars = values.filter(({ field }) => field.kind !== "list");
  const lists = values.filter(({ field }) => field.kind === "list");
  return (
    <>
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
        <ListTable key={field.id} field={field} rows={Array.isArray(value) ? value : []} />
      ))}
    </>
  );
}

/** Столько колонок помещается на экран телефона без прокрутки таблицы вбок */
const PHONE_COLUMNS = 4;
const CELL = "px-1.5 py-1.5 first:pl-3 sm:px-3";
const WIDE_ONLY = "hidden sm:table-cell";

/**
 * Строки поля-списка таблицей, например упражнения с подходами, повторами и весом.
 * Строки стоят под своей группой мышц, а ширина колонок не зависит от содержимого:
 * таблицы разных дней читаются друг под другом. На телефоне слова, например «на каждую
 * руку», стоят под названием строки, а не отдельной колонкой: так видны все числа
 */
function ListTable({
  field,
  rows,
}: {
  readonly field: TemplateField;
  readonly rows: ReadonlyArray<ListRow>;
}) {
  const grouped = groupColumn(field);
  const columns = (field.columns ?? []).filter(({ id }) => id !== grouped?.id);
  const isWords = ({ kind }: Column, index: number) => index > 0 && kind !== "number";
  const words = columns.filter(isWords);
  const phoneColumns = columns.length - words.length;
  const groups = savedRowGroups(field, rows);
  // Без подписи строки без группы читались бы как продолжение предыдущей группы
  const titled = groups.some(({ name }) => name);
  return (
    <div className="overflow-x-auto rounded-lg bg-raised/60">
      <table
        className={cn(
          "w-full table-fixed text-sm sm:min-w-md",
          phoneColumns > PHONE_COLUMNS && "min-w-md",
        )}
      >
        <caption className="px-3 pt-2 text-left text-xs text-muted">{field.label}</caption>
        <thead className="text-left text-xs text-faint">
          <tr>
            {columns.map((column, index) => (
              <th
                key={column.id}
                scope="col"
                className={cn(
                  CELL,
                  "font-normal",
                  !index && columns.length > 2 && "w-2/5",
                  isWords(column, index) && WIDE_ONLY,
                )}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.map(({ name, indices }) => (
            <Fragment key={name}>
              {titled ? (
                <tr className="border-t border-line/60">
                  <th
                    scope="rowgroup"
                    colSpan={phoneColumns}
                    className="px-3 pt-2 pb-1 text-left text-xs font-medium text-info"
                  >
                    {name || NO_GROUP}
                  </th>
                  {/* Отдельная ячейка: colSpan на скрытые колонки добавил бы на телефоне пустую */}
                  {words.length ? <td colSpan={words.length} className={WIDE_ONLY} /> : null}
                </tr>
              ) : null}
              {indices.map((index) => {
                const row = rows[index] ?? {};
                const note = words
                  .flatMap((column) => {
                    const cell = row[column.id];
                    return cell === undefined ? [] : [formatScalar(column, cell)];
                  })
                  .join(" · ");
                return (
                  <tr key={index} className="border-t border-line/60">
                    {columns.map((column, position) => {
                      const cell = row[column.id];
                      return (
                        <td
                          key={column.id}
                          className={cn(
                            CELL,
                            "break-words tabular-nums",
                            isWords(column, position) && WIDE_ONLY,
                          )}
                        >
                          {cell === undefined ? (
                            <span className="text-faint">—</span>
                          ) : (
                            formatScalar(column, cell)
                          )}
                          {position === 0 && note ? (
                            <span className="block text-xs text-muted sm:hidden">{note}</span>
                          ) : null}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
