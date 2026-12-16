import { useState } from "react";

import { cn } from "@/lib/cn";

import type { Entry, Template, TemplateField } from "./api";
import { formatShortDay } from "./dates";
import { useTemplateEntries } from "./hooks";
import { ProgressChart } from "./ProgressChart";
import { formatNumber } from "./templates";
import {
  exerciseProgress,
  exercisesByGroup,
  LOAD_HINTS,
  metricChange,
  metricPoints,
  sorenessByDate,
  type ExerciseProgress,
  type Metric,
  type Session,
  type SorenessLevel,
} from "./workout";

/** Сколько последних тренировок показывать полоской крепатуры */
const SORENESS_STRIP = 8;
const NO_GROUP = "Без группы";

const LEVEL_STYLES: Readonly<Record<SorenessLevel, string>> = {
  none: "bg-emerald-400",
  moderate: "bg-amber-400",
  strong: "bg-red-400",
};

/**
 * Сравнение строк поля-списка по записям, например упражнений тренировки: каждое
 * упражнение по весу, повторам, подходам и объёму, по группам мышц и с крепатурой
 * из записей типа следующего дня
 */
export function ExerciseComparison({
  field,
  entries,
  followUp,
}: {
  readonly field: TemplateField;
  readonly entries: ReadonlyArray<Entry>;
  /** Тип записи следующего дня, например «Крепатура» */
  readonly followUp: Template | undefined;
}) {
  const { data: followUpEntries = [] } = useTemplateEntries(followUp?.id);
  const soreness = followUp ? sorenessByDate(followUp, followUpEntries) : new Map();
  const exercises = exerciseProgress(field, entries, soreness);
  if (!exercises.length) {
    return null;
  }
  return (
    <section aria-label={`Сравнение: ${field.label}`} className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">{field.label}</h2>
      {exercisesByGroup(field, exercises).map(({ name, exercises: list }) => (
        <section
          key={name}
          aria-label={name || NO_GROUP}
          className="flex flex-col gap-3 rounded-xl border border-line p-3"
        >
          <GroupHeader name={name} exercises={list} tracked={Boolean(followUp)} />
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {list.map((exercise) => (
              <ExerciseCard key={exercise.key} exercise={exercise} />
            ))}
          </div>
        </section>
      ))}
    </section>
  );
}

/** Последняя тренировка группы: самая поздняя среди её упражнений */
function lastSession(exercises: ReadonlyArray<ExerciseProgress>): Session | undefined {
  return exercises
    .flatMap(({ sessions }) => sessions.slice(-1))
    .sort((a, b) => a.date.localeCompare(b.date))
    .at(-1);
}

/** Группа мышц: крепатура после последней тренировки и подсказка, как менять нагрузку */
function GroupHeader({
  name,
  exercises,
  tracked,
}: {
  readonly name: string;
  readonly exercises: ReadonlyArray<ExerciseProgress>;
  /** Отмечается ли крепатура: без типа следующего дня подсказка не нужна */
  readonly tracked: boolean;
}) {
  const last = lastSession(exercises);
  return (
    <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h3 className="font-medium">{name || NO_GROUP}</h3>
      {tracked && name && last ? (
        <>
          <span className="text-xs text-muted">
            Крепатура после {formatShortDay(last.date)}: {last.soreness?.label ?? "не отмечена"}
          </span>
          <span className="text-xs text-ink">{LOAD_HINTS[last.soreness?.level ?? "unknown"]}</span>
        </>
      ) : null}
    </header>
  );
}

function signed(value: number, unit: string | null): string {
  const sign = value > 0 ? "+" : value < 0 ? "−" : "±";
  const amount = formatNumber(Math.abs(value));
  return unit ? `${sign}${amount} ${unit}` : `${sign}${amount}`;
}

/** Упражнение: выбор метрики, график, изменение к прошлой тренировке и полоска крепатуры */
function ExerciseCard({ exercise }: { readonly exercise: ExerciseProgress }) {
  const [chosen, setChosen] = useState(exercise.primary);
  const metric: Metric | undefined =
    exercise.metrics.find(({ key }) => key === chosen) ?? exercise.metrics[0];
  const points = metric ? metricPoints(exercise, metric.key) : [];
  const change = metricChange(points);

  return (
    <article aria-label={exercise.name} className="flex flex-col gap-2">
      <header className="flex flex-col gap-1.5">
        <h4 className="truncate text-sm font-medium" title={exercise.name}>
          {exercise.name}
        </h4>
        {exercise.metrics.length > 1 ? (
          <span
            role="group"
            aria-label={`Метрика: ${exercise.name}`}
            className="flex flex-wrap gap-1"
          >
            {exercise.metrics.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                aria-pressed={key === metric?.key}
                title={label}
                onClick={() => setChosen(key)}
                className={cn(
                  "rounded-md border border-line px-2 py-0.5 text-xs text-muted hover:text-ink",
                  key === metric?.key && "border-accent bg-accent/15 text-ink",
                )}
              >
                {shortLabel(label)}
              </button>
            ))}
          </span>
        ) : null}
      </header>
      {metric ? (
        <ProgressChart
          subject={exercise.name}
          series={{
            key: `${exercise.key}:${metric.key}`,
            label: metric.label,
            unit: metric.unit,
            points,
          }}
        />
      ) : null}
      {change.sincePrevious !== null && metric ? (
        <p className="text-xs text-muted">
          К прошлой тренировке:{" "}
          <span className="text-ink">{signed(change.sincePrevious, metric.unit)}</span>
        </p>
      ) : null}
      <SorenessStrip sessions={exercise.sessions} />
    </article>
  );
}

/** Короткая подпись метрики для кнопки: «Объём: подходы × повторы» → «Объём» */
function shortLabel(label: string): string {
  return label.split(":")[0] ?? label;
}

/** Крепатура после последних тренировок упражнения: цвет — сила, подсказка — дата и ответ */
function SorenessStrip({ sessions }: { readonly sessions: ReadonlyArray<Session> }) {
  const recent = sessions.slice(-SORENESS_STRIP);
  if (!recent.some(({ soreness }) => soreness)) {
    return null;
  }
  return (
    <ul aria-label="Крепатура после тренировок" className="flex items-center gap-1">
      <span className="mr-1 text-xs text-faint">Крепатура:</span>
      {recent.map(({ date, soreness }) => {
        const text = `${formatShortDay(date)}: ${soreness?.label ?? "не отмечена"}`;
        return (
          <li
            key={date}
            title={text}
            aria-label={text}
            className={cn(
              "size-2.5 rounded-full",
              soreness ? LEVEL_STYLES[soreness.level] : "border border-line",
            )}
          />
        );
      })}
    </ul>
  );
}
