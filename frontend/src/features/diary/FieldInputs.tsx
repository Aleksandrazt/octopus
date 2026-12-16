import { Plus, X } from "lucide-react";
import type { CSSProperties } from "react";

import { Button, IconButton } from "@/components/ui/Button";
import { Field, Input, Select } from "@/components/ui/Field";
import { cn } from "@/lib/cn";

import type { Column, Template, TemplateField } from "./api";
import {
  groupColumn,
  labelWithUnit,
  rowGroups,
  type FieldInputs,
  type RowInput,
} from "./templates";

/** Подпись строки без группы в списке с группами */
const NO_GROUP = "Без группы";

/** Поля шаблона: числа с единицей в подписи, текст, выбор варианта и списки строк */
export function TemplateInputs({
  template,
  inputs,
  onInput,
}: {
  readonly template: Template;
  readonly inputs: FieldInputs;
  readonly onInput: (id: string, value: FieldInputs[string]) => void;
}) {
  return (
    <fieldset className="grid grid-cols-2 gap-3 rounded-lg border border-line p-3 sm:grid-cols-3">
      <legend className="px-1 text-xs font-medium text-muted">{template.name}</legend>
      {template.fields.map((field) => {
        const input = inputs[field.id];
        if (field.kind === "list") {
          return (
            <ListInput
              key={field.id}
              field={field}
              rows={typeof input === "string" || !input ? [] : input}
              onRows={(rows) => onInput(field.id, rows)}
            />
          );
        }
        if (field.kind === "choice") {
          return (
            <ChoiceInput
              key={field.id}
              label={field.label}
              options={field.options ?? []}
              value={typeof input === "string" ? input : ""}
              onChange={(value) => onInput(field.id, value)}
            />
          );
        }
        return (
          <Field
            key={field.id}
            label={labelWithUnit(field)}
            // Текст длиннее числа: название песни не должно обрезаться
            className={field.kind === "text" ? "col-span-full" : undefined}
          >
            {(control) => (
              <Input
                {...control}
                value={typeof input === "string" ? input : ""}
                inputMode={field.kind === "number" ? "decimal" : undefined}
                maxLength={field.kind === "number" ? 20 : 2000}
                onChange={(event) => onInput(field.id, event.target.value)}
              />
            )}
          </Field>
        );
      })}
    </fieldset>
  );
}

/**
 * Выбор одного варианта кнопками, например «Ноги: нет · лёгкая · сильная».
 * Повторное нажатие снимает выбор: поле можно оставить незаполненным
 */
function ChoiceInput({
  label,
  options,
  value,
  onChange,
}: {
  readonly label: string;
  readonly options: ReadonlyArray<string>;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="col-span-full flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted">{label}</span>
      <span className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={value === option}
            onClick={() => onChange(value === option ? "" : option)}
            className={cn(
              "h-8 rounded-md border border-line px-3 text-sm text-muted hover:bg-raised hover:text-ink",
              value === option && "border-accent bg-accent/15 text-ink",
            )}
          >
            {option}
          </button>
        ))}
      </span>
    </div>
  );
}

/** Ячейка строки списка по виду колонки: число, текст или выбор из вариантов */
function CellInput({
  column,
  label,
  value,
  onChange,
}: {
  readonly column: Column;
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  if (column.kind === "choice") {
    return (
      <Select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">—</option>
        {(column.options ?? []).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
        {/* Вариант могли убрать из шаблона: значение записи всё равно видно */}
        {value && !column.options?.includes(value) ? <option value={value}>{value}</option> : null}
      </Select>
    );
  }
  return (
    <Input
      aria-label={label}
      value={value}
      inputMode={column.kind === "number" ? "decimal" : undefined}
      maxLength={column.kind === "number" ? 20 : 2000}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

/** Запас ширины выбора под отступы и стрелку списка */
const CHOICE_PADDING = "3rem";

/**
 * Ширина колонки строки на широком экране: название растягивается, число узкое,
 * выбор — по самому длинному варианту, чтобы «на каждую руку» читалось целиком.
 * Ширины фиксированные: шапка и строки — отдельные сетки и должны совпадать
 */
function track(column: Column): string {
  if (column.kind === "text") {
    return "minmax(8rem, 1fr)";
  }
  if (column.kind === "number") {
    return "5.5rem";
  }
  const longest = Math.max(1, ...(column.options ?? []).map((option) => option.length));
  return `calc(${longest}ch + ${CHOICE_PADDING})`;
}

/** Кнопка «Убрать» в конце строки */
const REMOVE_TRACK = "2rem";

/**
 * Список строк с колонками, например упражнения: название, подходы, повторы и вес.
 * Если у списка есть колонка группы, строки разбиты по группам, например по группам
 * мышц, и новая строка добавляется сразу в нужную группу
 */
export function ListInput({
  field,
  rows,
  onRows,
}: {
  readonly field: TemplateField;
  readonly rows: ReadonlyArray<RowInput>;
  readonly onRows: (rows: RowInput[]) => void;
}) {
  const group = groupColumn(field);
  // В списке без групп пустая строка в конце не нужна: новую добавляет кнопка
  const shown = rows.length || group ? rows : [{}];
  const changeCell = (index: number, column: string, value: string) =>
    onRows(shown.map((row, position) => (position === index ? { ...row, [column]: value } : row)));
  const remove = (index: number) => onRows(shown.filter((_, position) => position !== index));
  const groups = rowGroups(field, shown);

  return (
    <div role="group" aria-label={field.label} className="col-span-full flex flex-col gap-2">
      <span className="text-xs font-medium text-muted">{field.label}</span>
      {groups.map(({ name, indices }) =>
        // Пустая группа «без группы» не нужна: строки туда не добавляются
        group && !name && !indices.length ? null : (
          <section
            key={name}
            aria-label={group ? name || NO_GROUP : undefined}
            className={cn("flex flex-col gap-1.5", group && "rounded-lg bg-raised/40 p-2")}
          >
            {group ? <h3 className="text-sm font-medium">{name || NO_GROUP}</h3> : null}
            <RowsTable
              field={field}
              // Группа видна заголовком; выбирать её нужно только строкам без группы
              hidden={group && name ? group.id : undefined}
              groupName={group ? name || NO_GROUP : undefined}
              rows={shown}
              indices={indices}
              onCell={changeCell}
              onRemove={remove}
            />
            {group && name ? (
              <Button
                className="w-fit"
                onClick={() => onRows([...shown, { [group.id]: name }])}
                aria-label={`Добавить строку: ${name}`}
              >
                <Plus className="size-4" />
                Добавить
              </Button>
            ) : null}
          </section>
        ),
      )}
      {group ? null : (
        <Button className="w-fit" onClick={() => onRows([...shown, {}])}>
          <Plus className="size-4" />
          Добавить строку
        </Button>
      )}
    </div>
  );
}

/** Подпись строки для скринридера: номер внутри группы, как строка видна на экране */
function rowLabel(position: number, groupName: string | undefined): string {
  return groupName ? `${groupName}, строка ${position + 1}` : `строка ${position + 1}`;
}

/**
 * Строки списка: на широком экране — таблица с шапкой, на узком — карточка на строку,
 * где у каждого поля своя подпись, и ничего не прячется за прокруткой вбок
 */
function RowsTable({
  field,
  hidden,
  groupName,
  rows,
  indices,
  onCell,
  onRemove,
}: {
  readonly field: TemplateField;
  /** Колонка, которую не показывать: группа уже в заголовке */
  readonly hidden?: string;
  /** Группа строк, если список делится на группы: входит в подписи полей */
  readonly groupName?: string;
  readonly rows: ReadonlyArray<RowInput>;
  readonly indices: ReadonlyArray<number>;
  readonly onCell: (index: number, column: string, value: string) => void;
  readonly onRemove: (index: number) => void;
}) {
  const columns = (field.columns ?? []).filter(({ id }) => id !== hidden);
  if (!indices.length) {
    return null;
  }
  const tracks = {
    "--row-tracks": [...columns.map(track), REMOVE_TRACK].join(" "),
  };
  const grid = "sm:grid sm:grid-cols-(--row-tracks) sm:gap-x-2";
  return (
    <div className="flex flex-col gap-1.5 text-sm" style={tracks as CSSProperties}>
      <div aria-hidden className={cn("hidden text-xs text-faint", grid)}>
        {columns.map((column) => (
          <span key={column.id} className="self-end">
            {labelWithUnit(column)}
          </span>
        ))}
      </div>
      {indices.map((index, position) => {
        const label = rowLabel(position, groupName);
        return (
          <div
            key={index}
            className={cn(
              "grid grid-cols-2 gap-2 rounded-md border border-line p-2",
              "sm:border-0 sm:p-0",
              grid,
            )}
          >
            {columns.map((column) => (
              <label
                key={column.id}
                className={cn(
                  "flex flex-col gap-0.5",
                  column.kind !== "number" && "col-span-2 sm:col-span-1",
                )}
              >
                <span className="text-xs text-faint sm:hidden">{labelWithUnit(column)}</span>
                <CellInput
                  column={column}
                  label={`${column.label}, ${label}`}
                  value={rows[index]?.[column.id] ?? ""}
                  onChange={(value) => onCell(index, column.id, value)}
                />
              </label>
            ))}
            <IconButton
              className="col-span-2 justify-self-end sm:col-span-1 sm:self-center"
              label={`Убрать: ${label}`}
              onClick={() => onRemove(index)}
            >
              <X className="size-4" />
            </IconButton>
          </div>
        );
      })}
    </div>
  );
}
