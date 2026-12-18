import { differenceInCalendarDays, format, isSameYear } from "date-fns";
import { ru } from "date-fns/locale/ru";

import type { BitrixTask, Project, TaskMarks, TaskQueue } from "./api";
import type { TaskSort } from "./options";

/** Папка «все задачи» и папка задач без проекта Битрикс24 */
export const ALL_FOLDERS = "all";
export const NO_GROUP_FOLDER = "none";

/** Ключ папки задачи: номер проекта Битрикс24 или NO_GROUP_FOLDER */
export function folderKey(groupId: number | null): string {
  return groupId === null ? NO_GROUP_FOLDER : String(groupId);
}

export type DeadlineState = "overdue" | "today" | "soon" | "later" | "none";

/** Сколько дней до срока считается «скоро» */
const SOON_DAYS = 3;

/** Насколько близок срок: просрочен, сегодня, в ближайшие дни, позже или не задан */
export function deadlineState(deadline: Date | null, now: Date): DeadlineState {
  if (!deadline) return "none";
  if (deadline.getTime() < now.getTime()) return "overdue";
  const days = differenceInCalendarDays(deadline, now);
  if (days === 0) return "today";
  return days <= SOON_DAYS ? "soon" : "later";
}

/** Срок коротко: «сегодня 18:00», «завтра 10:00», «20 дек», «5 янв 2027» */
export function formatDeadline(deadline: Date, now: Date): string {
  const days = differenceInCalendarDays(deadline, now);
  const time = format(deadline, "HH:mm");
  if (days === 0) return `сегодня ${time}`;
  if (days === 1) return `завтра ${time}`;
  if (days === -1) return `вчера ${time}`;
  const pattern = isSameYear(deadline, now) ? "d MMM" : "d MMM yyyy";
  return format(deadline, pattern, { locale: ru });
}

/** Задача без срока уходит в конец списка при сортировке по сроку */
function byDeadline(left: BitrixTask, right: BitrixTask): number {
  const a = left.deadline?.getTime() ?? Number.POSITIVE_INFINITY;
  const b = right.deadline?.getTime() ?? Number.POSITIVE_INFINITY;
  return a === b ? 0 : Math.sign(a - b);
}

function byPriority(left: BitrixTask, right: BitrixTask): number {
  return (right.priority ?? 0) - (left.priority ?? 0);
}

function byChanged(left: BitrixTask, right: BitrixTask): number {
  return (right.changedAt?.getTime() ?? 0) - (left.changedAt?.getTime() ?? 0);
}

/** Порядок сравнений для каждой сортировки; номер задачи — последний ключ */
const COMPARATORS = {
  priority: [byPriority, byDeadline],
  deadline: [byDeadline, byPriority],
  changed: [byChanged],
} as const satisfies Record<TaskSort, ReadonlyArray<(a: BitrixTask, b: BitrixTask) => number>>;

/** Место в своей очереди: сначала «сейчас» и «дальше», отложенные в конце */
const QUEUE_RANKS: Readonly<Record<TaskQueue, number>> = { now: 0, next: 1, paused: 3 };
const UNMARKED_RANK = 2;

/** Новый массив задач: сначала по своей очереди, затем в выбранном порядке */
export function sortTasks(
  tasks: ReadonlyArray<BitrixTask>,
  sort: TaskSort,
  marks: TaskMarks = new Map(),
): BitrixTask[] {
  const rank = (task: BitrixTask) => {
    const queue = marks.get(task.id);
    return queue ? QUEUE_RANKS[queue] : UNMARKED_RANK;
  };
  const comparators = [
    (left: BitrixTask, right: BitrixTask) => rank(left) - rank(right),
    ...COMPARATORS[sort],
  ];
  return [...tasks].sort((left, right) => {
    for (const compare of comparators) {
      const result = compare(left, right);
      if (result !== 0) return result;
    }
    return left.id - right.id;
  });
}

/** Теги задач папки с числом задач: сначала частые, затем по алфавиту */
export function folderTags(
  tasks: ReadonlyArray<BitrixTask>,
  folder: string,
): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const task of tasks) {
    if (folder !== ALL_FOLDERS && folderKey(task.groupId) !== folder) continue;
    for (const tag of new Set(task.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name, "ru"));
}

/** Задачи выбранной папки с любым из тегов, у которых номер или название содержит строку */
export function filterTasks(
  tasks: ReadonlyArray<BitrixTask>,
  folder: string,
  search: string,
  tags: ReadonlyArray<string> = [],
): BitrixTask[] {
  const needle = search.trim().toLocaleLowerCase("ru");
  return tasks.filter(
    (task) =>
      (folder === ALL_FOLDERS || folderKey(task.groupId) === folder) &&
      (!tags.length || task.tags.some((tag) => tags.includes(tag))) &&
      (!needle ||
        String(task.id).includes(needle) ||
        task.title.toLocaleLowerCase("ru").includes(needle)),
  );
}

/** Репозитории, связанные с проектом Битрикс24 */
export function linkedProjects(
  projects: ReadonlyArray<Project>,
  groupId: number | null,
): Project[] {
  if (groupId === null) return [];
  return projects.filter((project) => project.bitrixGroups.some((group) => group.id === groupId));
}
