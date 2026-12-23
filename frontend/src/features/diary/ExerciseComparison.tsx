import { useState } from "react";

import { Collapsible } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatShortDay } from "@/lib/dates";

import type { Entry, Template, TemplateField } from "./api";
import { useTemplateEntries } from "./hooks";
import { ProgressChart } from "./ProgressChart";
import { formatScalar, NO_GROUP, signedAmount } from "./templates";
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

const LEVEL_STYLES: Readonly<Record<SorenessLevel, string>> = {
  none: "bg-success",
  moderate: "bg-warning",
  strong: "bg-danger",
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
  collapsed,
  onToggle,
}: {
  readonly field: TemplateField;
  readonly entries: ReadonlyArray<Entry>;
  /** Тип записи следующего дня, например «Крепатура» */
  readonly followUp: Template | undefined;
  /** Ключи свёрнутых блоков: всё поле, группы мышц и отдельные упражнения */
  readonly collapsed: ReadonlySet<string>;
  readonly onToggle: (key: string) => void;
}) {
  const { data: followUpEntries = [] } = useTemplateEntries(followUp?.id);
  const soreness = followUp ? sorenessByDate(followUp, followUpEntries) : new Map();
  const exercises = exerciseProgress(field, entries, soreness);
  if (!exercises.length) {
    return null;
  }
  return (
    <Collapsible
      title={field.label}
      titleClassName="text-lg font-semibold"
      open={!collapsed.has(field.id)}
      onToggle={() => onToggle(field.id)}
    >
      <div className="flex flex-col gap-3">
        {exercisesByGroup(field, exercises).map(({ name, exercises: list }) => {
          const key = `${field.id}/${name}`;
          return (
            <Collapsible
              key={key}
              level={3}
              title={name || NO_GROUP}
              summary={<GroupSummary name={name} exercises={list} tracked={Boolean(followUp)} />}
              open={!collapsed.has(key)}
              onToggle={() => onToggle(key)}
              className="rounded-xl border border-line p-3"
            >
              <div className="grid items-start gap-3 md:grid-cols-2">
                {list.map((exercise) => (
                  <ExerciseCard
                    key={exercise.key}
                    exercise={exercise}
                    open={!collapsed.has(exercise.key)}
                    onToggle={() => onToggle(exercise.key)}
                  />
                ))}
              </div>
            </Collapsible>
          );
        })}
      </div>
    </Collapsible>
  );
}

/** Последняя тренировка группы: самая поздняя среди её упражнений */
function lastSession(exercises: ReadonlyArray<ExerciseProgress>): Session | undefined {
  return exercises
    .flatMap(({ sessions }) => sessions.slice(-1))
    .sort((a, b) => a.date.localeCompare(b.date))
    .at(-1);
}

/** Итог группы мышц: число упражнений, крепатура после последней тренировки и подсказка, как менять нагрузку */
function GroupSummary({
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
    <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span>упражнений: {exercises.length}</span>
      {tracked && name && last ? (
        <>
          <span>
            Крепатура после {formatShortDay(last.date)}: {last.soreness?.label ?? "не отмечена"}
          </span>
          <span className="text-ink">{LOAD_HINTS[last.soreness?.level ?? "unknown"]}</span>
        </>
      ) : null}
    </span>
  );
}

/** Упражнение: выбор метрики, график, изменение к прошлой тренировке и полоска крепатуры */
function ExerciseCard({
  exercise,
  open,
  onToggle,
}: {
  readonly exercise: ExerciseProgress;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const [chosen, setChosen] = useState(exercise.primary);
  const metric: Metric | undefined =
    exercise.metrics.find(({ key }) => key === chosen) ?? exercise.metrics[0];
  const points = metric ? metricPoints(exercise, metric.key) : [];
  const change = metricChange(points);
  const last = points.at(-1);

  return (
    <Collapsible
      as="article"
      level={4}
      title={exercise.name}
      titleClassName="text-sm"
      // В открытой карточке последнее значение уже стоит над графиком
      summary={!open && metric && last ? formatScalar(metric, last.value) : undefined}
      open={open}
      onToggle={onToggle}
      className="rounded-xl border border-line bg-panel p-3"
    >
      <div className="flex flex-col gap-2">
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
        {metric ? (
          <ProgressChart
            subject={exercise.name}
            framed={false}
            series={{
              key: `${exercise.key}:${metric.key}`,
              label: metric.label,
              unit: metric.unit,
              points,
            }}
          />
        ) : null}
        {/* Место под обе строки занято всегда, поэтому карточки одного ряда одной высоты */}
        <div className="flex min-h-9 flex-col gap-1 text-xs text-muted">
          {change.sincePrevious !== null && metric ? (
            <p>
              К прошлой тренировке:{" "}
              <span className="text-ink">{signedAmount(change.sincePrevious, metric.unit)}</span>
            </p>
          ) : (
            <p>Сравнить пока не с чем</p>
          )}
          <SorenessStrip sessions={exercise.sessions} />
        </div>
      </div>
    </Collapsible>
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
