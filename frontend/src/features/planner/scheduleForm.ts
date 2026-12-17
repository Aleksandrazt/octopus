import type { Frequency, Routine, RoutineDraft } from "./api";

/** Совпадает с MAX_EVERY в services/planner/schema/plan.py */
export const EVERY_MAX = 365;

/** Расписание регулярного дела в виде значений формы */
export interface ScheduleValues {
  readonly frequency: Frequency;
  readonly every: string;
  readonly weekdays: ReadonlyArray<number>;
}

export type Schedule = Pick<RoutineDraft, "frequency" | "every" | "weekdays">;

export function weeklySchedule(weekday: number): ScheduleValues {
  return { frequency: "weekly", every: "1", weekdays: [weekday] };
}

export function scheduleOf(routine: Routine): ScheduleValues {
  return {
    frequency: routine.frequency,
    every: String(routine.every),
    weekdays: routine.weekdays,
  };
}

/** Недельному повтору нужны дни недели */
export function missingWeekdays(values: ScheduleValues): boolean {
  return values.frequency === "weekly" && values.weekdays.length === 0;
}

/** Расписание для API или null, если интервал вне границ или не выбраны дни недели */
export function toSchedule(values: ScheduleValues): Schedule | null {
  const every = Number(values.every);
  if (!Number.isInteger(every) || every < 1 || every > EVERY_MAX || missingWeekdays(values)) {
    return null;
  }
  return {
    frequency: values.frequency,
    every,
    weekdays: values.frequency === "weekly" ? values.weekdays : [],
  };
}
