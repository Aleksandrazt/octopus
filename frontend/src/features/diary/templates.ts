import { formatShortDay } from "@/lib/dates";

import type {
  Column,
  Entry,
  FieldValue,
  FieldValues,
  ListRow,
  ScalarValue,
  Template,
  TemplateField,
} from "./api";

/** Строка списка в форме: значения колонок строками, как их набирает пользователь */
export type RowInput = Readonly<Record<string, string>>;
/** Значения полей в форме: строка у простого поля, строки у списка */
export type FieldInputs = Readonly<Record<string, string | ReadonlyArray<RowInput>>>;

const NUMBER = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });

/** Число из поля ввода: запятая и точка одинаково отделяют дробную часть */
export function parseNumber(input: string): number | null {
  const normalized = input.trim().replace(/\s/g, "").replace(",", ".");
  if (!normalized) {
    return null;
  }
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

export function formatNumber(value: number): string {
  return NUMBER.format(value);
}

/** Подпись поля или колонки с единицей: «Рабочий вес, кг» */
export function labelWithUnit({
  label,
  unit,
}: {
  readonly label: string;
  readonly unit: string | null;
}): string {
  return unit ? `${label}, ${unit}` : label;
}

/** Простое значение для показа: число с единицей измерения или текст */
export function formatScalar(column: Pick<Column, "unit">, value: ScalarValue): string {
  if (typeof value === "number") {
    return column.unit ? `${formatNumber(value)} ${column.unit}` : formatNumber(value);
  }
  return value;
}

/** Строка списка одной строкой: «Присед · 3 · 10 · 50 кг» */
function formatRow(columns: ReadonlyArray<Column>, row: ListRow): string {
  return columns
    .flatMap((column) => {
      const value = row[column.id];
      return value === undefined ? [] : [formatScalar(column, value)];
    })
    .join(" · ");
}

/** Значение поля для показа; строки списка разделены точкой с запятой */
export function formatValue(field: TemplateField, value: FieldValue): string {
  if (Array.isArray(value)) {
    return value.map((row) => formatRow(field.columns ?? [], row)).join("; ");
  }
  return formatScalar(field, value);
}

/** Значение в поле ввода: дробная часть через запятую, как её вводят и показывают */
function scalarInput(value: ScalarValue): string {
  return typeof value === "number" ? String(value).replace(".", ",") : value;
}

function rowInput(row: ListRow): RowInput {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, scalarInput(value)]));
}

/** Строки списка в строки формы, например план шаблона */
export function rowInputs(rows: ReadonlyArray<ListRow>): RowInput[] {
  return rows.map(rowInput);
}

/** Значения записи в строки формы по полям шаблона */
export function inputsFromValues(
  fields: ReadonlyArray<TemplateField>,
  values: FieldValues,
): FieldInputs {
  return Object.fromEntries(
    fields.map(({ id, kind }) => {
      const value = values[id];
      if (kind === "list") {
        return [id, Array.isArray(value) ? value.map(rowInput) : []];
      }
      return [id, value === undefined || Array.isArray(value) ? "" : scalarInput(value)];
    }),
  );
}

/** Одинаковы ли значения формы без учёта пробелов по краям и пустых строк списка */
export function sameInputs(a: FieldInputs, b: FieldInputs): boolean {
  const normalize = (inputs: FieldInputs) =>
    JSON.stringify(
      Object.entries(inputs)
        .map(([key, value]) => [
          key,
          typeof value === "string"
            ? value.trim()
            : value.map((row) => Object.values(row).map((cell) => cell.trim())),
        ])
        .filter(([, value]) => value !== "" && !(Array.isArray(value) && !value.length))
        .sort(([x], [y]) => String(x).localeCompare(String(y))),
    );
  return normalize(a) === normalize(b);
}

/**
 * Границы чисел записи; совпадают с NUMBER_LIMITS в services/diary/template_policy.py.
 * Дневник хранит счётные величины — подходы, повторы, вес, шаги, — отрицательных среди них нет
 */
const MIN_NUMBER = 0;
const MAX_NUMBER = 1_000_000;
/** Более узкий предел для единиц, у которых он понятен: рабочий вес в килограммах */
const UNIT_MAX_NUMBER: Readonly<Record<string, number>> = { кг: 1_000 };

/** Наибольшее число для поля или колонки с этой единицей */
export function maxNumber(unit: string | null): number {
  return UNIT_MAX_NUMBER[unit?.trim().toLocaleLowerCase("ru") ?? ""] ?? MAX_NUMBER;
}

/** Ключ ошибки ячейки списка: поле, номер строки в форме и колонка */
export function cellKey(fieldId: string, row: number, columnId: string): string {
  return `${fieldId}/${row}/${columnId}`;
}

interface ParsedValues {
  readonly values: FieldValues;
  /** Подписи полей и колонок, где набрано не число, число вне границ или неизвестный вариант */
  readonly invalid: string[];
  /** Текст ошибки по ключу поля (id) или ячейки (cellKey) — для подсветки в форме */
  readonly errors: Readonly<Record<string, string>>;
}

type ParsedScalar =
  | { readonly value?: ScalarValue; readonly error?: undefined }
  | {
      readonly value?: undefined;
      readonly error: string;
    };

interface Scalar {
  readonly kind: string;
  readonly unit: string | null;
  readonly options: ReadonlyArray<string> | null;
}

function parseScalar(column: Scalar, input: string): ParsedScalar {
  const trimmed = input.trim();
  if (!trimmed) {
    return {};
  }
  if (column.kind === "text") {
    return { value: trimmed };
  }
  if (column.kind === "choice") {
    // Вариант могли убрать из шаблона после записи: такой сервер не примет
    return column.options?.includes(trimmed)
      ? { value: trimmed }
      : { error: "Выбери вариант из списка" };
  }
  const number = parseNumber(trimmed);
  const max = maxNumber(column.unit);
  if (number === null) {
    return { error: "Нужно число" };
  }
  return number < MIN_NUMBER || number > max
    ? { error: `Число от ${formatNumber(MIN_NUMBER)} до ${formatNumber(max)}` }
    : { value: number };
}

/** Строки списка в значения: пустые строки и строки с одной группой пропускаются, числа проверяются */
function parseRows(
  field: TemplateField,
  rows: ReadonlyArray<RowInput>,
  invalid: string[],
  errors: Record<string, string>,
) {
  const parsed: ListRow[] = [];
  rows.forEach((row, index) => {
    const values: Record<string, ScalarValue> = {};
    for (const column of field.columns ?? []) {
      const { value, error } = parseScalar(column, row[column.id] ?? "");
      if (error !== undefined) {
        invalid.push(`${field.label}: ${column.label}`);
        errors[cellKey(field.id, index, column.id)] = error;
      } else if (value !== undefined) {
        values[column.id] = value;
      }
    }
    // Строка только с группой — это нажатое и не заполненное «Добавить» в группе
    if (Object.keys(values).some((id) => id !== field.groupBy)) {
      parsed.push(values);
    }
  });
  return parsed;
}

/** Строки формы в значения записи: пустые поля пропускаются, числа проверяются */
export function valuesFromInputs(
  fields: ReadonlyArray<TemplateField>,
  inputs: FieldInputs,
): ParsedValues {
  const values: Record<string, FieldValue> = {};
  const invalid: string[] = [];
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const input = inputs[field.id] ?? "";
    if (field.kind === "list") {
      const rows = parseRows(field, typeof input === "string" ? [] : input, invalid, errors);
      if (rows.length) {
        values[field.id] = rows;
      }
      continue;
    }
    const { value, error } = parseScalar(field, typeof input === "string" ? input : "");
    if (error !== undefined) {
      invalid.push(field.label);
      errors[field.id] = error;
    } else if (value !== undefined) {
      values[field.id] = value;
    }
  }
  return { values, invalid, errors };
}

/** Поля шаблона, у которых в записи есть значение, в порядке шаблона */
export function filledFields(template: Template, values: FieldValues) {
  return template.fields.flatMap((field) => {
    const value = values[field.id];
    const empty = value === undefined || (Array.isArray(value) && !value.length);
    return empty ? [] : [{ field, value }];
  });
}

/** Точка динамики: дата записи и значение числового поля */
export interface ProgressPoint {
  readonly date: string;
  readonly value: number;
}

/** Изменение от первого замера к последнему со знаком: «−1,5 кг», «+2» */
export function changeLabel(
  column: Pick<Column, "unit">,
  points: ReadonlyArray<ProgressPoint>,
): string {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last || points.length < 2) {
    return "";
  }
  return signedAmount(last.value - first.value, column.unit);
}

/** Знак изменения: прибавка, убыль или без изменений */
function signOf(value: number): string {
  if (value > 0) {
    return "+";
  }
  return value < 0 ? "−" : "±";
}

/** Изменение со знаком и единицей: «+2,5 кг», «−1», «±0» */
export function signedAmount(value: number, unit: string | null): string {
  const amount = `${signOf(value)}${formatNumber(Math.abs(value))}`;
  return unit ? `${amount} ${unit}` : amount;
}

/** График динамики: подпись, единица и точки по датам */
export interface ProgressSeries {
  readonly key: string;
  readonly label: string;
  readonly unit: string | null;
  readonly points: ProgressPoint[];
}

/** Графики числовых полей шаблона; списки сравниваются по строкам, см. workout.ts */
export function progressSeries(
  template: Template,
  entries: ReadonlyArray<Entry>,
): ProgressSeries[] {
  return template.fields
    .filter(({ kind }) => kind === "number")
    .map((field) => ({
      key: field.id,
      label: field.label,
      unit: field.unit,
      points: entries.flatMap(({ date, values }) => {
        const value = values[field.id];
        return typeof value === "number" ? [{ date, value }] : [];
      }),
    }));
}

/** Колонка с названием строки списка, например упражнения: первая текстовая */
export function nameColumn(field: Pick<TemplateField, "columns">): Column | undefined {
  return field.columns?.find(({ kind }) => kind === "text");
}

/** Ключ названия без учёта регистра и пробелов: «присед» и «Присед » — одно упражнение */
export function nameKey(name: string): string {
  return name.trim().toLocaleLowerCase("ru");
}

/**
 * Строки плана для новой записи. Пустые ячейки плана заполняются значениями той же
 * строки (по названию) из прошлой записи: план задаёт упражнения, подходы и повторы,
 * а рабочий вес переносится с прошлой тренировки
 */
function presetRows(field: TemplateField, previous: ListRow[]): RowInput[] {
  const name = nameColumn(field);
  const last = new Map(
    previous.flatMap((row) => {
      const title = name ? row[name.id] : undefined;
      return typeof title === "string" ? [[nameKey(title), row] as const] : [];
    }),
  );
  return (field.preset ?? []).map((row) => {
    const title = name ? row[name.id] : undefined;
    const before = typeof title === "string" ? last.get(nameKey(title)) : undefined;
    return rowInput({ ...before, ...row });
  });
}

/** Знакомое название строки списка и действующие группы шаблона, в которых оно встречалось */
export interface KnownName {
  readonly title: string;
  readonly groups: ReadonlySet<string>;
}

/**
 * Знакомые названия строк списка, например упражнения тренировки: сначала из плана,
 * затем из прошлых записей от новых к старым. Повторы с другим регистром не дублируются,
 * а их группы объединяются. Группы, убранные из шаблона, не учитываются
 */
export function knownNames(field: TemplateField, entries: ReadonlyArray<Entry>): KnownName[] {
  const name = nameColumn(field);
  if (!name) {
    return [];
  }
  const group = groupColumn(field);
  const recorded = [...entries].reverse().flatMap((entry) => {
    const rows = entry.values[field.id];
    return Array.isArray(rows) ? rows : [];
  });
  const names = new Map<string, { readonly title: string; readonly groups: Set<string> }>();
  for (const row of [...(field.preset ?? []), ...recorded]) {
    const title = row[name.id];
    if (typeof title !== "string" || !title.trim()) {
      continue;
    }
    const key = nameKey(title);
    const known = names.get(key) ?? { title: title.trim(), groups: new Set<string>() };
    names.set(key, known);
    const rowGroup = group ? row[group.id] : undefined;
    if (typeof rowGroup === "string" && group?.options?.includes(rowGroup)) {
      known.groups.add(rowGroup);
    }
  }
  return [...names.values()];
}

/**
 * Названия для подсказок в группе: сначала её собственные, затем те, у которых действующей
 * группы нет, например добавленные из Telegram. Строкам без группы подходят все названия
 */
export function namesInGroup(names: ReadonlyArray<KnownName>, group: string): string[] {
  const suggested = group
    ? [
        ...names.filter(({ groups }) => groups.has(group)),
        ...names.filter(({ groups }) => !groups.size),
      ]
    : names;
  return suggested.map(({ title }) => title);
}

/** Значения новой записи: у списков с планом — его строки, остальные поля пусты */
export function presetInputs(template: Template, previous?: Entry): FieldInputs {
  return Object.fromEntries(
    template.fields
      .filter(({ kind, preset }) => kind === "list" && preset?.length)
      .map((field) => {
        const rows = previous?.values[field.id];
        return [field.id, presetRows(field, Array.isArray(rows) ? rows : [])];
      }),
  );
}

/** Подпись строк списка, у которых группа не выбрана */
export const NO_GROUP = "Без группы";

/** Группа строк списка по колонке-выбору: подпись и номера строк по порядку */
interface RowGroup {
  /** Вариант выбора; пустая строка — строки без группы */
  readonly name: string;
  readonly indices: number[];
}

/** Колонка, по которой строки списка делятся на группы, например группа мышц */
export function groupColumn(field: Pick<TemplateField, "columns" | "groupBy">): Column | undefined {
  return field.columns?.find(({ id, kind }) => id === field.groupBy && kind === "choice");
}

type GroupedField = Pick<TemplateField, "columns" | "groupBy">;
type GroupedRows = ReadonlyArray<Readonly<Record<string, ScalarValue>>>;

/** Раскладывает строки по вариантам группы; keepRemoved — не терять варианты, убранные из шаблона */
function groupRows(field: GroupedField, rows: GroupedRows, keepRemoved: boolean): RowGroup[] {
  const column = groupColumn(field);
  if (!column) {
    return [{ name: "", indices: rows.map((_, index) => index) }];
  }
  const options = column.options ?? [];
  const byName = new Map<string, number[]>(options.map((option) => [option, []]));
  rows.forEach((row, index) => {
    const value = row[column.id];
    const name = typeof value === "string" && (keepRemoved || byName.has(value)) ? value : "";
    byName.set(name, [...(byName.get(name) ?? []), index]);
  });
  return [...byName]
    .map(([name, indices]) => ({ name, indices }))
    .sort((a, b) => Number(a.name === "") - Number(b.name === ""));
}

/**
 * Группы строк для редактора в порядке вариантов выбора, в том числе пустые; строки без
 * группы или с убранным из шаблона вариантом — в конце: группу им нужно выбрать заново
 */
export function rowGroups(field: GroupedField, rows: GroupedRows): RowGroup[] {
  return groupRows(field, rows, false);
}

/**
 * Группы строк для чтения, только непустые. Убранный из шаблона вариант остаётся группой
 * со своим названием: в записи он сохранён; строки без группы — в конце
 */
export function savedRowGroups(field: GroupedField, rows: GroupedRows): RowGroup[] {
  return groupRows(field, rows, true).filter(({ indices }) => indices.length);
}

/** Цитата из записи: текст записи и подпись из текстовых полей (автор, источник) */
export interface QuoteParts {
  readonly text: string;
  readonly signature: string;
}

export function quoteOf(template: Template, entry: Entry): QuoteParts | null {
  if (template.display !== "quote" || !entry.text?.trim()) {
    return null;
  }
  const signature = template.fields
    .filter(({ kind }) => kind === "text")
    .flatMap(({ id }) => {
      const value = entry.values[id];
      return typeof value === "string" && value ? [value] : [];
    })
    .join(", ");
  return { text: entry.text.trim(), signature };
}

/** Подстановка в шаблоне заголовка: {дата} или {подпись поля} */
const PLACEHOLDER = /\{([^{}]+)\}/g;
const DATE_PLACEHOLDER = "дата";

/** Подписи из шаблона заголовка, как их набрали */
function placeholderNames(pattern: string): string[] {
  return [...pattern.matchAll(PLACEHOLDER)].map(([, name = ""]) => name.trim());
}

/**
 * Заголовок записи по шаблону её типа, как его соберёт Diary: дата словами и значения
 * полей по подписям. null — у типа заголовок вводится вручную или получился пустым
 */
export function titleFromPattern(
  template: Template,
  day: string,
  values: FieldValues,
): string | null {
  if (!template.titlePattern) {
    return null;
  }
  const byLabel = new Map(template.fields.map((field) => [field.label.toLowerCase(), field]));
  const title = template.titlePattern.replace(PLACEHOLDER, (_, name: string) => {
    const key = name.trim().toLowerCase();
    if (key === DATE_PLACEHOLDER) {
      return formatShortDay(day);
    }
    const field = byLabel.get(key);
    const value = field ? values[field.id] : undefined;
    // Как в Diary: число без разделителя разрядов и с запятой
    return value === undefined || Array.isArray(value) ? "" : String(value).replace(".", ",");
  });
  return title.split(/\s+/).filter(Boolean).join(" ") || null;
}

/** Поля, которые уже есть в заголовке записи: при просмотре их незачем повторять */
export function titleFieldIds(template: Template): Set<string> {
  const names = new Set(
    placeholderNames(template.titlePattern ?? "").map((name) => name.toLowerCase()),
  );
  return new Set(
    template.fields.filter(({ label }) => names.has(label.toLowerCase())).map(({ id }) => id),
  );
}

/** Подписи из шаблона заголовка, которых нет среди простых полей типа */
export function unknownTitleFields(
  pattern: string,
  fields: ReadonlyArray<Pick<TemplateField, "label" | "kind">>,
): string[] {
  const allowed = new Set([
    DATE_PLACEHOLDER,
    ...fields.filter(({ kind }) => kind !== "list").map(({ label }) => label.trim().toLowerCase()),
  ]);
  return placeholderNames(pattern).filter((name) => !allowed.has(name.toLowerCase()));
}

/** Как вводится заголовок: вручную, по шаблону типа или не нужен, как у цитаты */
type TitleMode = "manual" | "pattern" | "none";

export function titleMode(template: Template | undefined): TitleMode {
  if (template?.titlePattern) {
    return "pattern";
  }
  return template?.display === "quote" ? "none" : "manual";
}

/** Свои записи дня и записи служебных типов, например «Ачивка»; порядок внутри групп прежний */
export function splitServiceEntries<T extends Pick<Entry, "templateId">>(
  entries: ReadonlyArray<T>,
  templates: ReadonlyArray<Pick<Template, "id" | "countsAsActivity">>,
): { readonly own: T[]; readonly service: T[] } {
  const serviceIds = new Set(
    templates.filter(({ countsAsActivity }) => !countsAsActivity).map(({ id }) => id),
  );
  const isService = ({ templateId }: T) => templateId !== null && serviceIds.has(templateId);
  return {
    own: entries.filter((entry) => !isService(entry)),
    service: entries.filter(isService),
  };
}
