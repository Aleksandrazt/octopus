import { format } from "date-fns";
import { ru } from "date-fns/locale/ru";

import { parseIsoDate } from "@/features/diary/dates";

import type { Frequency, PlanSource, Routine } from "./api";

/** Дни недели по ISO, как в services/planner/recurrence.py: 1 — понедельник */
export const WEEKDAYS = [
  { value: 1, short: "Пн", long: "пн" },
  { value: 2, short: "Вт", long: "вт" },
  { value: 3, short: "Ср", long: "ср" },
  { value: 4, short: "Чт", long: "чт" },
  { value: 5, short: "Пт", long: "пт" },
  { value: 6, short: "Сб", long: "сб" },
  { value: 7, short: "Вс", long: "вс" },
] as const;

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  daily: "Дни",
  weekly: "Недели",
  monthly: "Месяцы",
};

export const SOURCE_LABELS: Record<PlanSource, string> = {
  manual: "Своё",
  tracker: "Трекер",
  publication: "Публикации",
  routine: "Регулярное",
  diary: "Дневник",
  roadmap: "Планы",
  notes: "Заметки",
  recipe: "Рецепты",
};

/** День недели по ISO для даты YYYY-MM-DD */
export function isoWeekday(day: string): number {
  const date = parseIsoDate(day) ?? new Date();
  return ((date.getDay() + 6) % 7) + 1;
}

/** Склонение: 1 день, 2 дня, 5 дней */
function plural(count: number, one: string, few: string, many: string): string {
  const lastTwo = count % 100;
  const last = count % 10;
  if (lastTwo >= 11 && lastTwo <= 14) {
    return many;
  }
  return last === 1 ? one : last >= 2 && last <= 4 ? few : many;
}

function every(count: number, one: string, few: string, many: string, single: string): string {
  return count === 1 ? single : `Раз в ${count} ${plural(count, one, few, many)}`;
}

function dayNames(weekdays: ReadonlyArray<number>): string {
  return WEEKDAYS.filter(({ value }) => weekdays.includes(value))
    .map(({ long }) => long)
    .join(", ");
}

/** Расписание словами: «Каждый день», «По пн, чт», «Раз в 2 недели: пн», «Каждый месяц, 15-го» */
export function describeSchedule(
  routine: Pick<Routine, "frequency" | "every" | "weekdays" | "startDate">,
): string {
  const startDay = parseIsoDate(routine.startDate)?.getDate() ?? 1;
  const descriptions: Record<Frequency, () => string> = {
    daily: () => every(routine.every, "день", "дня", "дней", "Каждый день"),
    weekly: () =>
      routine.every === 1
        ? `По ${dayNames(routine.weekdays)}`
        : `${every(routine.every, "неделю", "недели", "недель", "")}: ${dayNames(routine.weekdays)}`,
    monthly: () =>
      `${every(routine.every, "месяц", "месяца", "месяцев", "Каждый месяц")}, ${startDay}-го`,
  };
  return descriptions[routine.frequency]();
}

/** «Среда, 16 декабря» */
export function dayTitle(day: string): string {
  const date = parseIsoDate(day) ?? new Date();
  const text = format(date, "EEEE, d MMMM", { locale: ru });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Часы и минуты события в часовом поясе браузера */
export function clock(moment: Date): string {
  return format(moment, "HH:mm");
}

/** «09:00–10:30» или «09:00» без конца */
export function timeRange(start: string | null, end: string | null): string | null {
  if (start === null) {
    return null;
  }
  return end === null ? start : `${start}–${end}`;
}
