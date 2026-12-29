import { addWeeks, eachDayOfInterval, isSameDay, isWeekend } from "date-fns";

import { formatWeek, toIsoDate, weekRange } from "@/lib/dates";

import type { BitrixTask, TaskDays, TaskPlan } from "./api";

export interface DayColumn {
  /** YYYY-MM-DD */
  readonly day: string;
  readonly date: Date;
  readonly tasks: ReadonlyArray<BitrixTask>;
}

/** Задачи без дня: просроченные или колонка личного плана Битрикс24 */
export interface PoolGroup {
  readonly key: string;
  readonly title: string;
  readonly tasks: ReadonlyArray<BitrixTask>;
  /** Колонка ещё не разложенных задач: показывается последней и свёрнутой */
  readonly backlog: boolean;
}

/** Неделя в списке «День» на карточке */
export interface DayChoices {
  readonly title: string;
  readonly days: ReadonlyArray<Date>;
}

export interface WeekBoard {
  /** Рабочие дни; выходной есть, если он сегодня или на нём стоит задача */
  readonly columns: ReadonlyArray<DayColumn>;
  readonly pool: ReadonlyArray<PoolGroup>;
  /** Просроченные на текущей неделе: без своего дня они ждут его, а не стоят на сроке */
  readonly overdue: ReadonlySet<number>;
  /** Дни этой недели и рабочие дни следующей: туда уходит несделанное */
  readonly choices: ReadonlyArray<DayChoices>;
}

/** Исполнитель задачи, если это не владелец вебхука и его имя известно */
export function otherAssignee(task: BitrixTask, ownerId: number): string | undefined {
  return task.responsible && task.responsible.id !== ownerId ? task.responsible.name : undefined;
}

/**
 * Неделя, в которую входит viewed. Задача стоит на своём дне из раскладки, а без него — на
 * дне срока. Раскладка прошлых недель для незавершённой задачи больше не действует: задача
 * снова ждёт дня. Просроченное видно на текущей неделе, колонки плана — на текущей и будущих
 */
export function weekBoard(plan: TaskPlan, days: TaskDays, viewed: Date, now: Date): WeekBoard {
  const week = eachDayOfInterval(weekRange(viewed));
  const weekDays = new Set(week.map(toIsoDate));
  const monday = toIsoDate(weekRange(viewed).start);
  const currentMonday = toIsoDate(weekRange(now).start);
  const isCurrent = monday === currentMonday;
  const nextWeek = addWeeks(viewed, 1);

  /** День задачи или null, если его ещё предстоит выбрать */
  const dayOf = (task: BitrixTask): string | null => {
    const own = days.get(task.id);
    if (own !== undefined && (own >= currentMonday || weekDays.has(own))) return own;
    if (!task.deadline || (isCurrent && task.deadline < now)) return null;
    return toIsoDate(task.deadline);
  };
  const isOverdue = ({ deadline }: BitrixTask) => isCurrent && deadline !== null && deadline < now;

  const placed = new Map<string, BitrixTask[]>();
  const waiting = (task: BitrixTask) => {
    const day = dayOf(task);
    // Срок позже этой недели не мешает взяться за задачу раньше; свой день — мешает
    return day === null || (!weekDays.has(day) && day > monday && day !== days.get(task.id));
  };
  const all = plan.stages.flatMap((stage) => stage.items);
  for (const task of all) {
    const day = dayOf(task);
    if (day !== null) placed.set(day, [...(placed.get(day) ?? []), task]);
  }

  const stages = monday < currentMonday ? [] : plan.stages;
  const pool: PoolGroup[] = [
    {
      key: "overdue",
      title: "Просрочено",
      tasks: all.filter((task) => isOverdue(task) && waiting(task)),
      backlog: false,
    },
    ...stages
      .map((stage) => ({
        key: String(stage.id),
        title: stage.title,
        tasks: stage.items.filter((task) => !isOverdue(task) && waiting(task)),
        backlog: stage.unplanned,
      }))
      .sort((left, right) => Number(left.backlog) - Number(right.backlog)),
  ];
  return {
    columns: week
      .map((date) => {
        const day = toIsoDate(date);
        return { day, date, tasks: placed.get(day) ?? [] };
      })
      .filter(({ date, tasks }) => !isWeekend(date) || tasks.length > 0 || isSameDay(date, now)),
    pool: pool.filter((group) => group.tasks.length > 0),
    overdue: new Set(all.filter(isOverdue).map((task) => task.id)),
    choices: [
      { title: formatWeek(viewed), days: week },
      {
        title: formatWeek(nextWeek),
        days: eachDayOfInterval(weekRange(nextWeek)).filter((date) => !isWeekend(date)),
      },
    ],
  };
}
