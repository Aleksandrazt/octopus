import { keysOf } from "@/lib/choices";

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
import { rowInputs, unknownTitleFields, valuesFromInputs, type RowInput } from "./templates";

/*
 * Состояние формы шаблона записи: строки полей и колонок, сборка шаблона для API и
 * проверка того, что мешает его сохранить. Отображение — в TemplateDialog и TemplateFields
 */

/** Наибольшее число полей и колонок, как в services/diary/schema/template.py */
export const MAX_FIELDS = 30;
export const MAX_COLUMNS = 10;
/** Длина идентификатора поля, как FIELD_ID_LENGTH в services/diary/schema/template.py */
const FIELD_ID_LENGTH = 12;
/** Разделитель вариантов выбора в поле ввода */
const OPTION_SEPARATOR = ",";

export const COLUMN_KIND_LABELS: Readonly<Record<ColumnKind, string>> = {
  number: "Число",
  text: "Текст",
  choice: "Выбор",
};
export const KIND_LABELS: Readonly<Record<FieldKind, string>> = {
  ...COLUMN_KIND_LABELS,
  list: "Список",
};
export const MEDIA_LABELS: Readonly<Record<RequiredMedia | "", string>> = {
  "": "Не обязательно",
  photo: "Нужно фото",
  video: "Нужно видео",
};
export const DISPLAY_LABELS: Readonly<Record<Display, string>> = {
  default: "Обычная карточка",
  quote: "Цитата: текст записи крупно, первое текстовое поле — автор",
};
/** Значения списков выбора в порядке подписей */
export const COLUMN_KIND_CHOICES = keysOf(COLUMN_KIND_LABELS);
export const KIND_CHOICES = keysOf(KIND_LABELS);
export const MEDIA_CHOICES = keysOf(MEDIA_LABELS);
export const DISPLAY_CHOICES = keysOf(DISPLAY_LABELS);

export interface ColumnRow {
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

export interface FieldRow extends Omit<ColumnRow, "kind"> {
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

export function newColumn(kind: ColumnKind = "number"): ColumnRow {
  return { id: newId(), label: "", kind, unit: "", options: "" };
}

export function newRow(): FieldRow {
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

export function rowsOf(template: Template | undefined): FieldRow[] {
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
export function listField(row: FieldRow): TemplateField {
  const { columns, groupBy } = listParts(row);
  return {
    ...toColumn(row),
    kind: "list",
    columns,
    groupBy,
    preset: null,
  };
}

export interface Settings {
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
  /** Текст ошибки ячейки плана по ключу ячейки (cellKey) — для подсветки в редакторе */
  readonly presetErrors: Readonly<Record<string, string>>;
}

/** Строки формы в шаблон для API: пустые строки отбрасываются */
export function toDraft(settings: Settings, rows: ReadonlyArray<FieldRow>): BuiltDraft {
  const invalidPreset: string[] = [];
  const presetErrors: Record<string, string> = {};
  const fields = rows
    .filter(({ label }) => label.trim())
    .map((row): FieldDraft => {
      if (row.kind !== "list") {
        return { ...toColumn(row), kind: row.kind, columns: null, groupBy: null, preset: null };
      }
      const field = listField(row);
      const { values, invalid, errors } = valuesFromInputs([field], { [field.id]: row.preset });
      invalidPreset.push(...invalid);
      Object.assign(presetErrors, errors);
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
    presetErrors,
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
export function problemsOf({ draft, invalidPreset }: BuiltDraft): string[] {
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
