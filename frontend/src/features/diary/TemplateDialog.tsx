import { Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";

import { Button, IconButton } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Input, Select } from "@/components/ui/Field";

import type { ColumnKind, Display, FieldKind, RequiredMedia, Template, TemplateDraft } from "./api";
import { useCreateTemplate, useUpdateTemplate } from "./hooks";
import { unknownTitleFields } from "./templates";

/** Наибольшее число полей и колонок, как в services/diary/schema/template.py */
const MAX_FIELDS = 30;
const MAX_COLUMNS = 10;

const KIND_LABELS: Readonly<Record<FieldKind, string>> = {
  number: "Число",
  text: "Текст",
  list: "Список",
};
const COLUMN_KIND_LABELS: Readonly<Record<ColumnKind, string>> = {
  number: "Число",
  text: "Текст",
};
const MEDIA_LABELS: Readonly<Record<RequiredMedia | "", string>> = {
  "": "Не обязательно",
  photo: "Нужно фото",
  video: "Нужно видео",
};
const DISPLAY_LABELS: Readonly<Record<Display, string>> = {
  default: "Обычная карточка",
  quote: "Цитата: текст записи крупно, первое текстовое поле — автор",
};

interface ColumnRow {
  /** Ключ строки формы; у сохранённой колонки совпадает с её идентификатором */
  readonly key: string;
  readonly id?: string;
  readonly label: string;
  readonly kind: ColumnKind;
  readonly unit: string;
}

interface FieldRow extends Omit<ColumnRow, "kind"> {
  readonly kind: FieldKind;
  readonly columns: ReadonlyArray<ColumnRow>;
}

function newColumn(kind: ColumnKind = "number"): ColumnRow {
  return { key: crypto.randomUUID(), label: "", kind, unit: "" };
}

function newRow(): FieldRow {
  return { ...newColumn(), columns: [] };
}

function rowsOf(template: Template | undefined): FieldRow[] {
  if (!template) {
    return [newRow()];
  }
  return template.fields.map(({ id, label, kind, unit, columns }) => ({
    key: id,
    id,
    label,
    kind,
    unit: unit ?? "",
    columns: (columns ?? []).map((column) => ({
      ...column,
      key: column.id,
      unit: column.unit ?? "",
    })),
  }));
}

/** Строка формы в поле или колонку для API: у текста и списка нет единицы */
function toColumn({ id, label, kind, unit }: Omit<ColumnRow, "kind"> & { kind: string }) {
  return {
    ...(id ? { id } : {}),
    label: label.trim(),
    unit: kind === "number" && unit.trim() ? unit.trim() : null,
  };
}

const TITLE_HINT_ID = "template-title-hint";

interface Settings {
  readonly name: string;
  readonly showInMemories: boolean;
  readonly requiredMedia: RequiredMedia | null;
  readonly display: Display;
  /** Шаблон заголовка как его набрали; пустая строка — заголовок вводится вручную */
  readonly titlePattern: string;
}

/** Строки формы в шаблон для API: пустые строки отбрасываются */
function toDraft(settings: Settings, rows: ReadonlyArray<FieldRow>): TemplateDraft {
  const fields = rows
    .filter(({ label }) => label.trim())
    .map((row) => ({
      ...toColumn(row),
      kind: row.kind,
      columns:
        row.kind === "list"
          ? row.columns
              .filter(({ label }) => label.trim())
              .map((column) => ({ ...toColumn(column), kind: column.kind }))
          : null,
    }));
  return {
    ...settings,
    name: settings.name.trim(),
    titlePattern: settings.titlePattern.trim() || null,
    fields,
  };
}

/** Подписи, которые повторяются без учёта регистра */
function repeated(labels: ReadonlyArray<string>): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  labels.forEach((label) => {
    const key = label.toLocaleLowerCase("ru");
    (seen.has(key) ? twice : seen).add(key);
  });
  return [...twice];
}

/** Что мешает сохранить шаблон; пустой список — можно сохранять */
function problemsOf(draft: TemplateDraft): string[] {
  const problems = [];
  const fields = repeated(draft.fields.map(({ label }) => label));
  if (fields.length) {
    problems.push(`Подписи полей повторяются: ${fields.join(", ")}`);
  }
  for (const field of draft.fields) {
    if (field.kind === "list" && !field.columns?.length) {
      problems.push(`У списка «${field.label}» нет колонок`);
    }
    const columns = repeated((field.columns ?? []).map(({ label }) => label));
    if (columns.length) {
      problems.push(`В списке «${field.label}» повторяются колонки: ${columns.join(", ")}`);
    }
  }
  const unknown = unknownTitleFields(draft.titlePattern ?? "", draft.fields);
  if (unknown.length) {
    problems.push(`В заголовке нет таких полей: ${unknown.join(", ")}`);
  }
  return problems;
}

/**
 * Создание и правка шаблона особой записи: название, поля и списки с колонками,
 * обязательное фото или видео, вид показа и показ в воспоминаниях.
 * onSaved получает UUID шаблона
 */
export function TemplateDialog({
  template,
  onClose,
  onSaved,
}: {
  readonly template?: Template;
  readonly onClose: () => void;
  readonly onSaved?: (id: string) => void;
}) {
  const [settings, setSettings] = useState<Settings>({
    name: template?.name ?? "",
    showInMemories: template?.showInMemories ?? false,
    requiredMedia: template?.requiredMedia ?? null,
    display: template?.display ?? "default",
    titlePattern: template?.titlePattern ?? "",
  });
  const [rows, setRows] = useState(() => rowsOf(template));
  const create = useCreateTemplate();
  const update = useUpdateTemplate(template?.id ?? "");
  const pending = create.isPending || update.isPending;
  const draft = toDraft(settings, rows);
  const problems = problemsOf(draft);
  const canSave = Boolean(draft.name) && draft.fields.length > 0 && !problems.length && !pending;

  const changeSettings = (changes: Partial<Settings>) =>
    setSettings((current) => ({ ...current, ...changes }));
  const changeRow = (key: string, changes: Partial<FieldRow>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...changes } : row)));

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (template) {
      update.mutate(draft, { onSuccess: () => (onSaved?.(template.id), onClose()) });
    } else {
      create.mutate(draft, { onSuccess: (id) => (onSaved?.(id), onClose()) });
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={template ? "Шаблон записи" : "Новый шаблон"}
      description="Особый тип записи со своими полями: замеры, упражнения, автор цитаты"
    >
      <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
        <Field label="Название" required>
          {(control) => (
            <Input
              {...control}
              value={settings.name}
              maxLength={100}
              autoFocus
              placeholder="Прогресс в спорте"
              onChange={(event) => changeSettings({ name: event.target.value })}
            />
          )}
        </Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-xs font-medium text-muted">Поля</legend>
          {rows.map((row, index) => (
            <div key={row.key} className="flex flex-col gap-2">
              <div className="grid grid-cols-[1fr_110px_90px_auto] items-end gap-2">
                <Input
                  aria-label={`Поле ${index + 1}: подпись`}
                  value={row.label}
                  maxLength={100}
                  placeholder="Вес"
                  onChange={(event) => changeRow(row.key, { label: event.target.value })}
                />
                <Select
                  aria-label={`Поле ${index + 1}: вид`}
                  value={row.kind}
                  onChange={(event) => {
                    const kind = event.target.value as FieldKind;
                    // Новый список сразу получает колонку названия, чтобы было что заполнять
                    const columns =
                      kind === "list" && !row.columns.length ? [newColumn("text")] : row.columns;
                    changeRow(row.key, { kind, columns });
                  }}
                >
                  {Object.entries(KIND_LABELS).map(([kind, label]) => (
                    <option key={kind} value={kind}>
                      {label}
                    </option>
                  ))}
                </Select>
                <Input
                  aria-label={`Поле ${index + 1}: единица`}
                  value={row.kind === "number" ? row.unit : ""}
                  disabled={row.kind !== "number"}
                  maxLength={20}
                  placeholder="кг"
                  onChange={(event) => changeRow(row.key, { unit: event.target.value })}
                />
                <IconButton
                  label={`Убрать поле ${index + 1}`}
                  disabled={rows.length === 1}
                  onClick={() => setRows((current) => current.filter(({ key }) => key !== row.key))}
                >
                  <Trash2 className="size-4" />
                </IconButton>
              </div>
              {row.kind === "list" ? (
                <ColumnsEditor
                  owner={row.label || `Поле ${index + 1}`}
                  columns={row.columns}
                  onColumns={(columns) => changeRow(row.key, { columns })}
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
            <p key={problem} role="alert" className="text-xs text-red-300">
              {problem}
            </p>
          ))}
          {template ? (
            <p className="text-xs text-muted">
              Убранное поле пропадёт из шаблона, а уже введённые значения останутся в записях до их
              следующей правки.
            </p>
          ) : null}
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Фото или видео">
            {(control) => (
              <Select
                {...control}
                value={settings.requiredMedia ?? ""}
                onChange={(event) =>
                  changeSettings({
                    requiredMedia: (event.target.value || null) as RequiredMedia | null,
                  })
                }
              >
                {Object.entries(MEDIA_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Вид записи">
            {(control) => (
              <Select
                {...control}
                value={settings.display}
                onChange={(event) => changeSettings({ display: event.target.value as Display })}
              >
                {Object.entries(DISPLAY_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <Field label="Заголовок записи">
          {(control) => (
            <Input
              {...control}
              // Подсказка видна всегда: всплывающая закрывала бы флажок ниже
              aria-describedby={TITLE_HINT_ID}
              value={settings.titlePattern}
              maxLength={200}
              placeholder="Например, Замер от {дата}"
              onChange={(event) => changeSettings({ titlePattern: event.target.value })}
            />
          )}
        </Field>
        <p id={TITLE_HINT_ID} className="-mt-2 text-xs text-muted">
          Пусто — заголовок вводится вручную. {"{дата}"} подставит дату записи, {"{Подпись поля}"} —
          значение поля.
        </p>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.showInMemories}
            className="size-4 accent-accent"
            onChange={(event) => changeSettings({ showInMemories: event.target.checked })}
          />
          Фото записей могут быть обложкой дня в календаре
        </label>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Отмена</Button>
          <Button type="submit" variant="primary" disabled={!canSave}>
            Сохранить
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Колонки поля-списка: подпись, вид и единица */
function ColumnsEditor({
  owner,
  columns,
  onColumns,
}: {
  readonly owner: string;
  readonly columns: ReadonlyArray<ColumnRow>;
  readonly onColumns: (columns: ColumnRow[]) => void;
}) {
  const change = (key: string, changes: Partial<ColumnRow>) =>
    onColumns(columns.map((column) => (column.key === key ? { ...column, ...changes } : column)));

  return (
    <div
      role="group"
      aria-label={`Колонки: ${owner}`}
      className="ml-4 flex flex-col gap-2 border-l border-line pl-3"
    >
      {columns.map((column, index) => (
        <div key={column.key} className="grid grid-cols-[1fr_100px_80px_auto] items-end gap-2">
          <Input
            aria-label={`Колонка ${index + 1}: подпись`}
            value={column.label}
            maxLength={100}
            placeholder={index ? "Повторы" : "Упражнение"}
            onChange={(event) => change(column.key, { label: event.target.value })}
          />
          <Select
            aria-label={`Колонка ${index + 1}: вид`}
            value={column.kind}
            onChange={(event) => change(column.key, { kind: event.target.value as ColumnKind })}
          >
            {Object.entries(COLUMN_KIND_LABELS).map(([kind, label]) => (
              <option key={kind} value={kind}>
                {label}
              </option>
            ))}
          </Select>
          <Input
            aria-label={`Колонка ${index + 1}: единица`}
            value={column.kind === "number" ? column.unit : ""}
            disabled={column.kind !== "number"}
            maxLength={20}
            placeholder="кг"
            onChange={(event) => change(column.key, { unit: event.target.value })}
          />
          <IconButton
            label={`Убрать колонку ${index + 1}`}
            disabled={columns.length === 1}
            onClick={() => onColumns(columns.filter(({ key }) => key !== column.key))}
          >
            <Trash2 className="size-4" />
          </IconButton>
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
