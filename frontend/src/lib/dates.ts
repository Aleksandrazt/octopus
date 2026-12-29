import {
  addDays,
  addMonths,
  differenceInCalendarYears,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameYear,
  isValid,
  parse,
  startOfMonth,
  startOfWeek,
  subYears,
} from "date-fns";
import { ru } from "date-fns/locale/ru";

const ISO_DATE = "yyyy-MM-dd";
const ISO_MONTH = "yyyy-MM";
/** Неделя в календаре начинается с понедельника */
const WEEK = { weekStartsOn: 1 } as const;

/** Календарная дата YYYY-MM-DD в часовом поясе браузера */
export function toIsoDate(date: Date): string {
  return format(date, ISO_DATE);
}

/** Часовой пояс браузера: в нём сервисы показывают события календаря и план дня */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function today(): string {
  return toIsoDate(new Date());
}

/** Разбирает YYYY-MM-DD из адреса; null для несуществующей даты */
export function parseIsoDate(value: string | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  const date = parse(value, ISO_DATE, new Date());
  return isValid(date) ? date : null;
}

/** Первое число месяца из YYYY-MM; при ошибке — текущий месяц */
export function parseMonth(value: string | null): Date {
  const date = value && /^\d{4}-\d{2}$/.test(value) ? parse(value, ISO_MONTH, new Date()) : null;
  return date && isValid(date) ? date : startOfMonth(new Date());
}

export function toIsoMonth(date: Date): string {
  return format(date, ISO_MONTH);
}

export function shiftMonth(month: Date, amount: number): Date {
  return addMonths(month, amount);
}

export function shiftDay(date: Date, amount: number): Date {
  return addDays(date, amount);
}

/** Неделя дня: начало понедельника и конец воскресенья */
export function weekRange(date: Date): { readonly start: Date; readonly end: Date } {
  return { start: startOfWeek(date, WEEK), end: endOfWeek(date, WEEK) };
}

/** Неделя дня для заголовка: «28 декабря – 3 января» */
export function formatWeek(date: Date): string {
  const { start, end } = weekRange(date);
  return [start, end].map((day) => format(day, "d MMMM", { locale: ru })).join(" – ");
}

/** Тот же день год назад; 29 февраля превращается в 28-е */
export function yearAgo(date: Date): Date {
  return subYears(date, 1);
}

/** Сколько лет прошло от даты записи до выбранного дня */
export function yearsBetween(entryDate: string, on: string): number {
  return differenceInCalendarYears(
    parse(on, ISO_DATE, new Date()),
    parse(entryDate, ISO_DATE, new Date()),
  );
}

/** «1 год назад», «3 года назад», «5 лет назад» */
export function yearsAgoLabel(years: number): string {
  return `${years} ${yearsWord(years)} назад`;
}

/** Слово «год» в падеже, который требует число: 1 год, 3 года, 5 лет, 11 лет */
function yearsWord(years: number): string {
  const lastTwo = years % 100;
  const last = years % 10;
  if (lastTwo >= 11 && lastTwo <= 14) {
    return "лет";
  }
  if (last === 1) {
    return "год";
  }
  return last >= 2 && last <= 4 ? "года" : "лет";
}

/** Все дни сетки месяца: с понедельника первой недели по воскресенье последней */
export function monthGrid(month: Date): Date[] {
  return eachDayOfInterval({
    start: startOfWeek(startOfMonth(month), WEEK),
    end: endOfWeek(endOfMonth(month), WEEK),
  });
}

/** Подписи дней недели с понедельника: «пн», «вт», … */
export function weekdayLabels(): string[] {
  const monday = startOfWeek(new Date(), WEEK);
  return Array.from({ length: 7 }, (_, index) =>
    format(addDays(monday, index), "EEEEEE", { locale: ru }),
  );
}

/** Короткие названия месяцев для выбора: «янв», «февр», … */
export function monthLabels(): string[] {
  return Array.from({ length: 12 }, (_, index) =>
    format(new Date(2000, index, 1), "LLL", { locale: ru }),
  );
}

export function formatMonth(month: Date): string {
  return format(month, "LLLL yyyy", { locale: ru });
}

/**
 * Заголовок дня во всех разделах: «Вторник, 15 декабря», а для другого года —
 * «Вторник, 15 декабря 2025»
 */
export function formatDay(date: Date, now: Date = new Date()): string {
  const pattern = isSameYear(date, now) ? "EEEE, d MMMM" : "EEEE, d MMMM yyyy";
  const text = format(date, pattern, { locale: ru });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** «15 декабря 2025» из даты YYYY-MM-DD: карточки воспоминаний, сроки и даты покупок */
export function formatShortDay(value: string): string {
  return format(parse(value, ISO_DATE, new Date()), "d MMMM yyyy", { locale: ru });
}
