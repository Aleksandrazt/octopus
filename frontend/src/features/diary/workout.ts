import { shiftDay, parseIsoDate, toIsoDate } from "@/lib/dates";

import type { Column, Entry, ListRow, Template, TemplateField } from "./api";
import { groupColumn, nameColumn, nameKey, type ProgressPoint } from "./templates";

/**
 * Сравнения записей с полем-списком, например тренировок: каждое упражнение по всем
 * числовым колонкам и объёму, а не только по рабочему весу, и крепатура на следующий день
 */

/** Ключ метрики объёма: произведение чисел строки, например подходы × повторы × вес */
export const VOLUME = "volume";

/** Метрика упражнения: числовая колонка списка или объём */
export interface Metric {
  readonly key: string;
  readonly label: string;
  readonly unit: string | null;
}

/** Одна тренировка упражнения: дата и значения метрик за день */
export interface Session {
  readonly date: string;
  readonly values: Readonly<Record<string, number>>;
  /** Крепатура группы мышц упражнения после этой тренировки, если её отметили */
  readonly soreness: Soreness | null;
}

/** Развитие одного упражнения по тренировкам */
export interface ExerciseProgress {
  readonly key: string;
  readonly name: string;
  /** Группа мышц; пустая строка — без группы */
  readonly group: string;
  readonly metrics: Metric[];
  /** Метрика по умолчанию: вес, если его записывают, иначе объём */
  readonly primary: string;
  readonly sessions: Session[];
}

/** Отметка крепатуры: вариант ответа и его сила от «нет» до самой сильной */
interface Soreness {
  readonly label: string;
  readonly level: SorenessLevel;
}

export type SorenessLevel = "none" | "moderate" | "strong";

/** Сколько дней после тренировки ещё засчитывается отметка крепатуры */
const SORENESS_WINDOW_DAYS = 2;

function numberColumns(field: TemplateField): Column[] {
  return (field.columns ?? []).filter(({ kind }) => kind === "number");
}

/** Объём строки: произведение её чисел, если их хотя бы два, например 3 × 10 × 50 */
function rowVolume(columns: ReadonlyArray<Column>, row: ListRow): number | null {
  const numbers = columns.flatMap(({ id }) => {
    const value = row[id];
    return typeof value === "number" ? [value] : [];
  });
  return numbers.length >= 2 ? numbers.reduce((product, value) => product * value, 1) : null;
}

function volumeMetric(columns: ReadonlyArray<Column>): Metric {
  const parts = columns.map(({ label }) => label.toLocaleLowerCase("ru")).join(" × ");
  return { key: VOLUME, label: parts ? `Объём: ${parts}` : "Объём", unit: null };
}

/**
 * Колонки-счётчики, которые за день складываются, а не берутся лучшим значением:
 * 2 подхода по 45 кг и 2 по 50 кг — это 4 подхода. Колонка узнаётся по подписи
 */
const SUMMED_COLUMN_LABELS: ReadonlySet<string> = new Set(["подходы"]);

function summed(column: Column): boolean {
  return SUMMED_COLUMN_LABELS.has(nameKey(column.label));
}

/** Значение метрики дня с ещё одной строкой: счётчики складываются, остальное — лучшее */
function combined(column: Column, before: number | undefined, value: number): number {
  if (before === undefined) {
    return value;
  }
  return summed(column) ? before + value : Math.max(before, value);
}

/** Метрики дня: счётчики и объём — сумма строк упражнения, остальные колонки — лучшее значение */
function dayValues(columns: ReadonlyArray<Column>, rows: ReadonlyArray<ListRow>) {
  const values: Record<string, number> = {};
  for (const row of rows) {
    for (const column of columns) {
      const value = row[column.id];
      if (typeof value === "number") {
        values[column.id] = combined(column, values[column.id], value);
      }
    }
    const volume = rowVolume(columns, row);
    if (volume !== null) {
      values[VOLUME] = (values[VOLUME] ?? 0) + volume;
    }
  }
  return values;
}

/** Сила крепатуры по номеру варианта: первый — «нет», последний из трёх и более — сильная */
function levelOf(index: number, count: number): SorenessLevel {
  if (index <= 0) {
    return "none";
  }
  return count >= 3 && index === count - 1 ? "strong" : "moderate";
}

/** Отметки крепатуры по группам мышц за дату записи крепатуры */
type SorenessByGroup = ReadonlyMap<string, Soreness>;

/**
 * Крепатура из записей типа следующего дня: поля-выборы, подписанные группами мышц,
 * например «Ноги: лёгкая». Группа сопоставляется без учёта регистра
 */
export function sorenessByDate(
  template: Template,
  entries: ReadonlyArray<Entry>,
): Map<string, SorenessByGroup> {
  const fields = template.fields.filter(({ kind }) => kind === "choice");
  return new Map(
    entries.map(({ date, values }) => [
      date,
      new Map(
        fields.flatMap(({ id, label, options }) => {
          const value = values[id];
          const index = typeof value === "string" ? (options ?? []).indexOf(value) : -1;
          return typeof value === "string" && index >= 0
            ? [[nameKey(label), { label: value, level: levelOf(index, options?.length ?? 0) }]]
            : [];
        }),
      ),
    ]),
  );
}

/** Отметки крепатуры после тренировки: первая запись в ближайшие дни до следующей тренировки */
function sorenessAfter(
  date: string,
  nextWorkout: string | undefined,
  soreness: ReadonlyMap<string, SorenessByGroup>,
): SorenessByGroup | undefined {
  const day = parseIsoDate(date);
  if (!day) {
    return undefined;
  }
  for (let shift = 1; shift <= SORENESS_WINDOW_DAYS; shift++) {
    const candidate = toIsoDate(shiftDay(day, shift));
    if (nextWorkout && candidate > nextWorkout) {
      return undefined;
    }
    const found = soreness.get(candidate);
    if (found) {
      return found;
    }
  }
  return undefined;
}

/**
 * Упражнения поля-списка по тренировкам с метриками и крепатурой на следующий день.
 * Строки без названия пропускаются: их не с чем сравнить
 */
export function exerciseProgress(
  field: TemplateField,
  entries: ReadonlyArray<Entry>,
  soreness: ReadonlyMap<string, SorenessByGroup> = new Map(),
): ExerciseProgress[] {
  const name = nameColumn(field);
  const group = groupColumn(field);
  const columns = numberColumns(field);
  if (!name) {
    return [];
  }
  const dates = entries.map(({ date }) => date);
  const byKey = new Map<string, { name: string; group: string; sessions: Session[] }>();
  entries.forEach(({ date, values }, position) => {
    const rows = values[field.id];
    const byExercise = new Map<string, ListRow[]>();
    for (const row of Array.isArray(rows) ? rows : []) {
      const title = row[name.id];
      if (typeof title === "string" && title.trim()) {
        byExercise.set(nameKey(title), [...(byExercise.get(nameKey(title)) ?? []), row]);
      }
    }
    const after = sorenessAfter(date, dates[position + 1], soreness);
    byExercise.forEach((exerciseRows, key) => {
      const first = exerciseRows[0] ?? {};
      const groupValue = group ? first[group.id] : undefined;
      const current = byKey.get(key) ?? {
        name: String(first[name.id]).trim(),
        group: typeof groupValue === "string" ? groupValue : "",
        sessions: [],
      };
      // Название и группа берутся из последней тренировки: их могли поправить
      const groupName = typeof groupValue === "string" ? groupValue : current.group;
      current.sessions.push({
        date,
        values: dayValues(columns, exerciseRows),
        soreness: (groupName && after?.get(nameKey(groupName))) || null,
      });
      byKey.set(key, { ...current, name: String(first[name.id]).trim(), group: groupName });
    });
  });
  const allMetrics: Metric[] = [
    ...columns.map(({ id, label, unit }) => ({ key: id, label, unit })),
    volumeMetric(columns),
  ];
  return [...byKey].map(([key, exercise]) => ({
    key: `${field.id}:${key}`,
    ...exercise,
    metrics: allMetrics.filter((metric) =>
      exercise.sessions.some(({ values }) => metric.key in values),
    ),
    primary: primaryMetric(columns, exercise.sessions),
  }));
}

/** Вес, если его записывают в этом упражнении, иначе объём, иначе первая колонка */
function primaryMetric(columns: ReadonlyArray<Column>, sessions: ReadonlyArray<Session>): string {
  const recorded = (key: string) => sessions.some(({ values }) => key in values);
  const weighted = columns.find(({ id, unit }) => unit && recorded(id));
  if (weighted) {
    return weighted.id;
  }
  return recorded(VOLUME) ? VOLUME : (columns.find(({ id }) => recorded(id))?.id ?? VOLUME);
}

/** Точки графика метрики: только тренировки, где у метрики есть значение */
export function metricPoints(exercise: ExerciseProgress, metric: string): ProgressPoint[] {
  return exercise.sessions.flatMap(({ date, values }) => {
    const value = values[metric];
    return value === undefined ? [] : [{ date, value }];
  });
}

/** Изменение метрики со знаком: к прошлой тренировке и к первой */
interface MetricChange {
  readonly sincePrevious: number | null;
  readonly sinceFirst: number | null;
}

export function metricChange(points: ReadonlyArray<ProgressPoint>): MetricChange {
  const last = points.at(-1);
  const previous = points.at(-2);
  const first = points[0];
  return {
    sincePrevious: last && previous ? last.value - previous.value : null,
    sinceFirst: last && first && points.length > 1 ? last.value - first.value : null,
  };
}

/** Подсказка, как менять нагрузку, по крепатуре после последней тренировки */
export const LOAD_HINTS: Readonly<Record<SorenessLevel | "unknown", string>> = {
  unknown: "Отметь крепатуру на следующий день — станет понятно, прибавлять ли нагрузку",
  none: "Крепатуры не было — можно прибавить вес или повторы",
  moderate: "Лёгкая крепатура — нагрузка подходит, закрепи её",
  strong: "Сильная крепатура — пока не прибавляй, повтори прошлую нагрузку",
};

/** Упражнения по группам мышц в порядке вариантов выбора, без группы — в конце */
export function exercisesByGroup(
  field: TemplateField,
  exercises: ReadonlyArray<ExerciseProgress>,
): { readonly name: string; readonly exercises: ExerciseProgress[] }[] {
  const options = groupColumn(field)?.options ?? [];
  const groups = new Map<string, ExerciseProgress[]>(options.map((option) => [option, []]));
  for (const exercise of exercises) {
    const name = groups.has(exercise.group) ? exercise.group : "";
    groups.set(name, [...(groups.get(name) ?? []), exercise]);
  }
  return [...groups]
    .filter(([, list]) => list.length)
    .map(([name, list]) => ({ name, exercises: list }))
    .sort((a, b) => Number(a.name === "") - Number(b.name === ""));
}
