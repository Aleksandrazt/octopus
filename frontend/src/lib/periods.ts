import { formatWeek, parseIsoDate, toIsoDate, weekRange } from "./dates";

/** Отрезок, которым листается план: день или неделя */
export interface Period {
  /** Шаг стрелок в днях */
  readonly days: number;
  readonly previous: string;
  readonly next: string;
  /** Кнопка возврата к текущему отрезку */
  readonly current: string;
  readonly title: (day: string) => string;
  readonly isCurrent: (day: string) => boolean;
}

/** Дата из YYYY-MM-DD; неверная строка — сегодня */
export const toDate = (day: string) => parseIsoDate(day) ?? new Date();
const weekKey = (date: Date) => toIsoDate(weekRange(date).start);

export const WEEK_PERIOD: Period = {
  days: 7,
  previous: "Предыдущая неделя",
  next: "Следующая неделя",
  current: "Эта неделя",
  title: (day) => formatWeek(toDate(day)),
  isCurrent: (day) => weekKey(toDate(day)) === weekKey(new Date()),
};
