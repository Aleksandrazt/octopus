import { format } from "date-fns";
import { ru } from "date-fns/locale/ru";

import { toIsoDate } from "@/lib/dates";

import type { CalendarEvent, DayPlan, PlanItem, PlanSource } from "./api";
import { clock, SOURCE_LABELS, timeRange } from "./schedule";

const DAY_START = "00:00";

/** Время события; если оно в другом дне, к нему добавляется дата: «22:00, 15 дек.» */
function momentLabel(moment: Date, day: string): string {
  return toIsoDate(moment) === day
    ? clock(moment)
    : `${clock(moment)}, ${format(moment, "d MMM", { locale: ru })}`;
}

/** Конец события ровно в полночь после открытого дня: «23:00–00:00» без даты */
function endsAtMidnight(end: Date, day: string): boolean {
  return clock(end) === DAY_START && toIsoDate(new Date(end.getTime() - 1)) === day;
}

/** Промежуток события относительно открытого дня */
export function eventRange(event: CalendarEvent, day: string): string | null {
  if (event.start === null) {
    return null;
  }
  return timeRange(momentLabel(event.start, day), endLabel(event.end, day));
}

/** Конец события: полночь следующего дня — конец открытого дня, без конца — ничего */
function endLabel(end: Date | null, day: string): string | null {
  if (end === null) {
    return null;
  }
  return endsAtMidnight(end, day) ? DAY_START : momentLabel(end, day);
}

/** Место события в ленте: начавшееся накануне стоит в начале дня */
function eventSlot(start: Date, day: string): string {
  return toIsoDate(start) < day ? DAY_START : clock(start);
}

export type Entry =
  | { readonly kind: "event"; readonly at: string; readonly event: CalendarEvent }
  | { readonly kind: "item"; readonly at: string; readonly item: PlanItem };

/** События календаря и дела со временем одной лентой по времени начала */
export function timedEntries(plan: DayPlan): Entry[] {
  const events = plan.calendar.events.flatMap((event): Entry[] =>
    !event.allDay && event.start !== null
      ? [{ kind: "event", at: eventSlot(event.start, plan.day), event }]
      : [],
  );
  const items = plan.items.flatMap((item): Entry[] =>
    item.startTime === null ? [] : [{ kind: "item", at: item.startTime, item }],
  );
  return [...events, ...items].sort((left, right) => left.at.localeCompare(right.at));
}

/** Порядок групп дел без времени: сначала своё и регулярное, дальше по разделам */
const GROUP_ORDER: ReadonlyArray<PlanSource> = [
  "manual",
  "routine",
  "tracker",
  "publication",
  "roadmap",
  "notes",
  "recipe",
  "diary",
];

interface ItemGroup {
  readonly key: PlanSource;
  readonly title: string;
  readonly items: ReadonlyArray<PlanItem>;
}

/** Группа дела: повторение регулярного дела — «Регулярное», остальное — по источнику */
function groupOf(item: PlanItem): PlanSource {
  return item.routineId ? "routine" : item.source;
}

/** Дела по группам источника в постоянном порядке; внутри группы порядок дня сохраняется */
export function groupItems(items: ReadonlyArray<PlanItem>): ItemGroup[] {
  return GROUP_ORDER.map((key) => ({
    key,
    title: SOURCE_LABELS[key],
    items: items.filter((item) => groupOf(item) === key),
  })).filter((group) => group.items.length > 0);
}
