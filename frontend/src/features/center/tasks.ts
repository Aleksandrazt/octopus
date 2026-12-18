import type { Area, Task, TaskChanges, TaskKind } from "./api";

interface Counts {
  readonly done: number;
  readonly total: number;
}

export interface AreaGroup {
  readonly area: Area;
  /** Все записи сервиса сверху вниз: порядок задаёт важность */
  readonly tasks: ReadonlyArray<Task>;
  readonly counts: Counts;
}

export function countTasks(tasks: ReadonlyArray<Task>): Counts {
  return { done: tasks.filter((task) => task.done).length, total: tasks.length };
}

/** Записи одного вида по сервисам в порядке сервисов; поиск оставляет сервисы с совпадениями */
export function groupByArea(
  areas: ReadonlyArray<Area>,
  tasks: ReadonlyArray<Task>,
  kind: TaskKind,
): AreaGroup[] {
  return areas.map((area) => {
    const own = tasks.filter((task) => task.kind === kind && task.area === area.area);
    return { area, tasks: own, counts: countTasks(own) };
  });
}

/** Совпадает ли запись с поиском без учёта регистра */
export function matches(task: Task, query: string): boolean {
  return task.text.toLocaleLowerCase("ru").includes(query.trim().toLocaleLowerCase("ru"));
}

/**
 * Применить правку к списку так же, как сервис: смена сервиса без места ставит запись
 * в конец, position — на это место среди записей того же вида и сервиса
 */
export function applyChange(
  tasks: ReadonlyArray<Task>,
  id: string,
  changes: TaskChanges,
): ReadonlyArray<Task> {
  const moving = tasks.find((task) => task.id_ === id);
  if (!moving) return tasks;
  const { position, ...fields } = changes;
  const changed = { ...moving, ...fields };
  if (position === undefined && changed.area === moving.area) {
    return tasks.map((task) => (task.id_ === id ? changed : task));
  }
  const rest = tasks.filter((task) => task.id_ !== id);
  const siblings = rest.filter((task) => task.kind === changed.kind && task.area === changed.area);
  const index = Math.min(position ?? siblings.length, siblings.length);
  const at = insertionIndex(rest, siblings, index);
  return [...rest.slice(0, at), changed, ...rest.slice(at)];
}

/** Место в общем списке: перед соседом с этим номером, после последнего соседа или в конце */
function insertionIndex<T>(
  all: ReadonlyArray<T>,
  siblings: ReadonlyArray<T>,
  index: number,
): number {
  const before = siblings[index];
  if (before) {
    return all.indexOf(before);
  }
  const last = siblings.at(-1);
  return last ? all.indexOf(last) + 1 : all.length;
}
