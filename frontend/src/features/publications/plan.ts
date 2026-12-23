import type { PlanPoint } from "./api";

/** Пункт плана в редакторе: id нужен только интерфейсу, чтобы строки не путались при удалении */
export interface EditablePlanPoint extends PlanPoint {
  readonly id: string;
}

export function editablePlan(plan: ReadonlyArray<PlanPoint>): ReadonlyArray<EditablePlanPoint> {
  return plan.map((point) => ({ ...point, id: crypto.randomUUID() }));
}

/** План для сервера: без id и без стёртых пунктов, которые сервер не примет */
export function savablePlan(plan: ReadonlyArray<EditablePlanPoint>): ReadonlyArray<PlanPoint> {
  return plan
    .filter((point) => point.text.trim())
    .map((point) => ({ text: point.text, done: point.done }));
}

/** Одинаковы ли пункты двух планов */
export function samePlan(left: ReadonlyArray<PlanPoint>, right: ReadonlyArray<PlanPoint>): boolean {
  return (
    left.length === right.length &&
    left.every(({ text, done }, index) => text === right[index]?.text && done === right[index].done)
  );
}
