import { Plus, Trash2 } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";

import { Button, IconButton } from "@/components/ui/Button";
import { ChoiceSelect, Field, Input, Select } from "@/components/ui/Field";
import { InlineNotice } from "@/components/ui/Notice";

import { ListInput } from "./ListInput";
import {
  COLUMN_KIND_CHOICES,
  COLUMN_KIND_LABELS,
  type ColumnRow,
  type FieldRow,
  KIND_CHOICES,
  KIND_LABELS,
  listField,
  MAX_COLUMNS,
  MAX_FIELDS,
  newColumn,
  newRow,
} from "./templateForm";

interface TemplateFieldsProps {
  readonly rows: ReadonlyArray<FieldRow>;
  readonly onRows: Dispatch<SetStateAction<FieldRow[]>>;
  /** Что мешает сохранить шаблон */
  readonly problems: ReadonlyArray<string>;
  /** Текст ошибки ячейки плана по ключу ячейки (cellKey) */
  readonly presetErrors: Readonly<Record<string, string>>;
  /** Правится сохранённый шаблон, а не создаётся новый */
  readonly editing: boolean;
}

/** Поля шаблона: подпись, вид и единица каждого, варианты выбора и списки с колонками */
export function TemplateFields({
  rows,
  onRows: setRows,
  problems,
  presetErrors,
  editing,
}: TemplateFieldsProps) {
  const changeRow = (id: string, changes: Partial<FieldRow>) =>
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...changes } : row)));

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-xs font-medium text-muted">Поля</legend>
      {rows.map((row, index) => (
        <div key={row.id} className="flex flex-col gap-2">
          <div className="grid grid-cols-[1fr_110px_90px_auto] items-end gap-2">
            <Input
              aria-label={`Поле ${index + 1}: подпись`}
              value={row.label}
              maxLength={100}
              placeholder="Вес"
              onChange={(event) => changeRow(row.id, { label: event.target.value })}
            />
            <ChoiceSelect
              aria-label={`Поле ${index + 1}: вид`}
              choices={KIND_CHOICES}
              label={(kind) => KIND_LABELS[kind]}
              value={row.kind}
              onChoose={(kind) => {
                // Новый список сразу получает колонку названия, чтобы было что заполнять
                const columns =
                  kind === "list" && !row.columns.length ? [newColumn("text")] : row.columns;
                changeRow(row.id, { kind, columns });
              }}
            />
            <Input
              aria-label={`Поле ${index + 1}: единица`}
              value={row.kind === "number" ? row.unit : ""}
              disabled={row.kind !== "number"}
              maxLength={20}
              placeholder="кг"
              onChange={(event) => changeRow(row.id, { unit: event.target.value })}
            />
            <IconButton
              label={`Убрать поле ${index + 1}`}
              disabled={rows.length === 1}
              onClick={() => setRows((current) => current.filter(({ id }) => id !== row.id))}
            >
              <Trash2 className="size-4" />
            </IconButton>
          </div>
          {row.kind === "choice" ? (
            <OptionsInput
              label={`Поле ${index + 1}: варианты`}
              value={row.options}
              onChange={(options) => changeRow(row.id, { options })}
            />
          ) : null}
          {row.kind === "list" ? (
            <ListEditor
              owner={row.label || `Поле ${index + 1}`}
              row={row}
              presetErrors={presetErrors}
              onChange={(changes) => changeRow(row.id, changes)}
            />
          ) : null}
        </div>
      ))}
      <Button
        className="w-fit"
        disabled={rows.length >= MAX_FIELDS}
        onClick={() => setRows((current) => [...current, newRow()])}
      >
        <Plus className="size-4" />
        Добавить поле
      </Button>
      {problems.map((problem) => (
        <InlineNotice key={problem}>{problem}</InlineNotice>
      ))}
      {editing ? (
        <p className="text-xs text-muted">
          Убранное поле пропадёт из шаблона, а уже введённые значения останутся в записях до их
          следующей правки.
        </p>
      ) : null}
    </fieldset>
  );
}

/** Варианты выбора через запятую, например «Ноги, Руки, Пресс, Спина» */
function OptionsInput({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  return (
    <Input
      aria-label={label}
      value={value}
      maxLength={500}
      placeholder="Варианты через запятую: нет, лёгкая, сильная"
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

/** Поле-список: колонки, группировка строк и план для новых записей */
function ListEditor({
  owner,
  row,
  presetErrors,
  onChange,
}: {
  readonly owner: string;
  readonly row: FieldRow;
  readonly presetErrors: Readonly<Record<string, string>>;
  readonly onChange: (changes: Partial<FieldRow>) => void;
}) {
  const choices = row.columns.filter(({ kind, label }) => kind === "choice" && label.trim());
  const field = listField(row);
  return (
    <div className="ml-4 flex flex-col gap-3 border-l border-line pl-3">
      <ColumnsEditor
        owner={owner}
        columns={row.columns}
        onColumns={(columns) => onChange({ columns })}
      />
      {choices.length ? (
        <Field label="Делить строки на группы по колонке">
          {(control) => (
            <Select
              {...control}
              value={field.groupBy ?? ""}
              onChange={(event) => onChange({ groupBy: event.target.value })}
            >
              <option value="">Без групп</option>
              {choices.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : null}
      {field.columns?.length ? (
        <div className="flex flex-col gap-1">
          <p className="text-xs text-muted">
            План подставится в каждую новую запись: заполни упражнения, подходы и повторы. Пустые
            ячейки, например рабочий вес, возьмутся из прошлой записи.
          </p>
          <ListInput
            field={{ ...field, label: `План: ${owner}` }}
            rows={row.preset}
            errors={presetErrors}
            onRows={(preset) => onChange({ preset })}
          />
        </div>
      ) : null}
    </div>
  );
}

/** Колонки поля-списка: подпись, вид, единица и варианты выбора */
function ColumnsEditor({
  owner,
  columns,
  onColumns,
}: {
  readonly owner: string;
  readonly columns: ReadonlyArray<ColumnRow>;
  readonly onColumns: (columns: ColumnRow[]) => void;
}) {
  const change = (id: string, changes: Partial<ColumnRow>) =>
    onColumns(columns.map((column) => (column.id === id ? { ...column, ...changes } : column)));

  return (
    <div role="group" aria-label={`Колонки: ${owner}`} className="flex flex-col gap-2">
      {columns.map((column, index) => (
        <div key={column.id} className="flex flex-col gap-1.5">
          <div className="grid grid-cols-[1fr_100px_80px_auto] items-end gap-2">
            <Input
              aria-label={`Колонка ${index + 1}: подпись`}
              value={column.label}
              maxLength={100}
              placeholder={index ? "Повторы" : "Упражнение"}
              onChange={(event) => change(column.id, { label: event.target.value })}
            />
            <ChoiceSelect
              aria-label={`Колонка ${index + 1}: вид`}
              choices={COLUMN_KIND_CHOICES}
              label={(kind) => COLUMN_KIND_LABELS[kind]}
              value={column.kind}
              onChoose={(kind) => change(column.id, { kind })}
            />
            <Input
              aria-label={`Колонка ${index + 1}: единица`}
              value={column.kind === "number" ? column.unit : ""}
              disabled={column.kind !== "number"}
              maxLength={20}
              placeholder="кг"
              onChange={(event) => change(column.id, { unit: event.target.value })}
            />
            <IconButton
              label={`Убрать колонку ${index + 1}`}
              disabled={columns.length === 1}
              onClick={() => onColumns(columns.filter(({ id }) => id !== column.id))}
            >
              <Trash2 className="size-4" />
            </IconButton>
          </div>
          {column.kind === "choice" ? (
            <OptionsInput
              label={`Колонка ${index + 1}: варианты`}
              value={column.options}
              onChange={(options) => change(column.id, { options })}
            />
          ) : null}
        </div>
      ))}
      <Button
        className="w-fit"
        disabled={columns.length >= MAX_COLUMNS}
        onClick={() => onColumns([...columns, newColumn()])}
      >
        <Plus className="size-4" />
        Добавить колонку
      </Button>
    </div>
  );
}
