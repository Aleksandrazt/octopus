import { Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";

import { Button, IconButton } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Input, Select } from "@/components/ui/Field";

import type {
  ColumnKind,
  Display,
  FieldDraft,
  FieldKind,
  RequiredMedia,
  Template,
  TemplateDraft,
  TemplateField,
} from "./api";
import { ListInput } from "./FieldInputs";
import { useCreateTemplate, useTemplates, useUpdateTemplate } from "./hooks";
import { rowInputs, unknownTitleFields, valuesFromInputs, type RowInput } from "./templates";

/** Наибольшее число полей и колонок, как в services/diary/schema/template.py */
const MAX_FIELDS = 30;
const MAX_COLUMNS = 10;
/** Длина идентификатора поля, как FIELD_ID_LENGTH в services/diary/schema/template.py */
const FIELD_ID_LENGTH = 12;
/** Разделитель вариантов выбора в поле ввода */
const OPTION_SEPARATOR = ",";

const COLUMN_KIND_LABELS: Readonly<Record<ColumnKind, string>> = {
  number: "Число",
  text: "Текст",
  choice: "Выбор",
};
const KIND_LABELS: Readonly<Record<FieldKind, string>> = {
  ...COLUMN_KIND_LABELS,
  list: "Список",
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
  /**
   * Идентификатор поля или колонки. Новым он задаётся сразу, чтобы план и группировка
   * могли ссылаться на колонку ещё до сохранения
   */
  readonly id: string;
  readonly label: string;
  readonly kind: ColumnKind;
  readonly unit: string;
  /** Варианты выбора через запятую, как их набрали */
  readonly options: string;
}

interface FieldRow extends Omit<ColumnRow, "kind"> {
  readonly kind: FieldKind;
  readonly columns: ReadonlyArray<ColumnRow>;
  /** Колонка-выбор, по которой строки списка делятся на группы; пусто — без групп */
  readonly groupBy: string;
  /** Строки плана в том виде, в каком их набирают в форме записи */
  readonly preset: ReadonlyArray<RowInput>;
}

function newId(): string {
  return crypto.randomUUID().replaceAll("-", "").slice(0, FIELD_ID_LENGTH);
}

function newColumn(kind: ColumnKind = "number"): ColumnRow {
  return { id: newId(), label: "", kind, unit: "", options: "" };
}

function newRow(): FieldRow {
  return { ...newColumn(), columns: [], groupBy: "", preset: [] };
}

function optionsText(options: ReadonlyArray<string> | null): string {
  return (options ?? []).join(`${OPTION_SEPARATOR} `);
}

function parseOptions(text: string): string[] {
  return text
    .split(OPTION_SEPARATOR)
    .map((option) => option.trim())
    .filter(Boolean);
}

function rowsOf(template: Template | undefined): FieldRow[] {
  if (!template) {
    return [newRow()];
  }
  return template.fields.map((field) => ({
    id: field.id,
    label: field.label,
    kind: field.kind,
    unit: field.unit ?? "",
    options: optionsText(field.options),
    columns: (field.columns ?? []).map((column) => ({
      ...column,
      unit: column.unit ?? "",
      options: optionsText(column.options),
    })),
    groupBy: field.groupBy ?? "",
    preset: rowInputs(field.preset ?? []),
  }));
}

/** Строка формы в поле или колонку для API: единица только у числа, варианты — у выбора */
function toColumn({ id, label, kind, unit, options }: Omit<ColumnRow, "kind"> & { kind: string }) {
  return {
    id,
    label: label.trim(),
    unit: kind === "number" && unit.trim() ? unit.trim() : null,
    options: kind === "choice" ? parseOptions(options) : null,
  };
}

/** Поле-список из строки формы: колонки с подписью; группировка — только по колонке-выбору */
function listParts(row: FieldRow) {
  const columns = row.columns
    .filter(({ label }) => label.trim())
    .map((column) => ({ ...toColumn(column), kind: column.kind }));
  const grouped = columns.some(({ id, kind }) => id === row.groupBy && kind === "choice");
  return { columns, groupBy: grouped ? row.groupBy : null };
}

/** Поле-список для редактора плана: так же, как его увидит форма записи */
function listField(row: FieldRow): TemplateField {
  const { columns, groupBy } = listParts(row);
  return {
    ...toColumn(row),
    kind: "list",
    columns,
    groupBy,
    preset: null,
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
  /** Тип записи на следующий день; пустая строка — не напоминать */
  readonly followUpTemplateId: string;
}

interface BuiltDraft {
  readonly draft: TemplateDraft;
  /** Ячейки плана с не числом или неизвестным вариантом */
  readonly invalidPreset: string[];
}

/** Строки формы в шаблон для API: пустые строки отбрасываются */
function toDraft(settings: Settings, rows: ReadonlyArray<FieldRow>): BuiltDraft {
  const invalidPreset: string[] = [];
  const fields = rows
    .filter(({ label }) => label.trim())
    .map((row): FieldDraft => {
      if (row.kind !== "list") {
        return { ...toColumn(row), kind: row.kind, columns: null, groupBy: null, preset: null };
      }
      const field = listField(row);
      const { values, invalid } = valuesFromInputs([field], { [field.id]: row.preset });
      invalidPreset.push(...invalid);
      const preset = values[field.id];
      return { ...field, preset: Array.isArray(preset) ? preset : null };
    });
  return {
    draft: {
      ...settings,
      name: settings.name.trim(),
      titlePattern: settings.titlePattern.trim() || null,
      followUpTemplateId: settings.followUpTemplateId || null,
      fields,
    },
    invalidPreset,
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

/** Что не так с вариантами выбора поля или колонки */
function optionProblems(owner: string, { kind, options }: Pick<FieldDraft, "kind" | "options">) {
  if (kind !== "choice") {
    return [];
  }
  if (!options?.length) {
    return [`У выбора «${owner}» нет вариантов`];
  }
  const twice = repeated(options);
  return twice.length ? [`В «${owner}» повторяются варианты: ${twice.join(", ")}`] : [];
}

/** Что мешает сохранить шаблон; пустой список — можно сохранять */
function problemsOf({ draft, invalidPreset }: BuiltDraft): string[] {
  const problems = [];
  const fields = repeated(draft.fields.map(({ label }) => label));
  if (fields.length) {
    problems.push(`Подписи полей повторяются: ${fields.join(", ")}`);
  }
  for (const field of draft.fields) {
    problems.push(...optionProblems(field.label, field));
    if (field.kind === "list" && !field.columns?.length) {
      problems.push(`У списка «${field.label}» нет колонок`);
    }
    for (const column of field.columns ?? []) {
      problems.push(...optionProblems(column.label, column));
    }
    const columns = repeated((field.columns ?? []).map(({ label }) => label));
    if (columns.length) {
      problems.push(`В списке «${field.label}» повторяются колонки: ${columns.join(", ")}`);
    }
  }
  if (invalidPreset.length) {
    problems.push(`В плане нужно поправить: ${invalidPreset.join(", ")}`);
  }
  const unknown = unknownTitleFields(draft.titlePattern ?? "", draft.fields);
  if (unknown.length) {
    problems.push(`В заголовке нет таких полей: ${unknown.join(", ")}`);
  }
  return problems;
}

/**
 * Создание и правка шаблона особой записи: название, поля и списки с колонками,
 * группы и план списка, обязательное фото или видео, вид показа, показ в воспоминаниях
 * и запись, которую нужно заполнить на следующий день. onSaved получает UUID шаблона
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
    followUpTemplateId: template?.followUpTemplateId ?? "",
  });
  const [rows, setRows] = useState(() => rowsOf(template));
  const { data: templates = [] } = useTemplates();
  const create = useCreateTemplate();
  const update = useUpdateTemplate(template?.id ?? "");
  const pending = create.isPending || update.isPending;
  const built = toDraft(settings, rows);
  const { draft } = built;
  const problems = problemsOf(built);
  const canSave = Boolean(draft.name) && draft.fields.length > 0 && !problems.length && !pending;

  const changeSettings = (changes: Partial<Settings>) =>
    setSettings((current) => ({ ...current, ...changes }));
  const changeRow = (id: string, changes: Partial<FieldRow>) =>
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...changes } : row)));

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
            <div key={row.id} className="flex flex-col gap-2">
              <div className="grid grid-cols-[1fr_110px_90px_auto] items-end gap-2">
                <Input
                  aria-label={`Поле ${index + 1}: подпись`}
                  value={row.label}
                  maxLength={100}
                  placeholder="Вес"
                  onChange={(event) => changeRow(row.id, { label: event.target.value })}
                />
                <Select
                  aria-label={`Поле ${index + 1}: вид`}
                  value={row.kind}
                  onChange={(event) => {
                    const kind = event.target.value as FieldKind;
                    // Новый список сразу получает колонку названия, чтобы было что заполнять
                    const columns =
                      kind === "list" && !row.columns.length ? [newColumn("text")] : row.columns;
                    changeRow(row.id, { kind, columns });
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
        <Field label="На следующий день напомнить заполнить">
          {(control) => (
            <Select
              {...control}
              value={settings.followUpTemplateId}
              onChange={(event) => changeSettings({ followUpTemplateId: event.target.value })}
            >
              <option value="">Не напоминать</option>
              {templates
                .filter(({ id }) => id !== template?.id)
                .map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
            </Select>
          )}
        </Field>
        <p className="-mt-2 text-xs text-muted">
          После новой записи в планировщике на следующий день появится дело со ссылкой на черновик,
          например отметить крепатуру после тренировки.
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
  onChange,
}: {
  readonly owner: string;
  readonly row: FieldRow;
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
            <Select
              aria-label={`Колонка ${index + 1}: вид`}
              value={column.kind}
              onChange={(event) => change(column.id, { kind: event.target.value as ColumnKind })}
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
