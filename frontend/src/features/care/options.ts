import { WEEKDAYS } from "@/features/planner/schedule";

import type { CarePeriod, MedicineKind } from "./api";

export { WEEKDAYS };

export const PERIOD_LABELS: Readonly<Record<CarePeriod, string>> = {
  morning: "Утро",
  evening: "Вечер",
};

export const KIND_LABELS: Readonly<Record<MedicineKind, string>> = {
  vitamin: "Витамин",
  supplement: "Добавка",
  medicine: "Лекарство",
};

/** Короткое имя дня недели по номеру ISO: 1 → «Пн» */
export function weekdayShort(weekday: number): string {
  return WEEKDAYS.find(({ value }) => value === weekday)?.short ?? String(weekday);
}

/** «каждый день» или «пн, ср, пт» */
export function weekdaysText(weekdays: ReadonlyArray<number>): string {
  if (!weekdays.length || weekdays.length === WEEKDAYS.length) {
    return "каждый день";
  }
  return WEEKDAYS.filter(({ value }) => weekdays.includes(value))
    .map(({ long }) => long)
    .join(", ");
}

/** «1 рецепт», «3 рецепта», «5 рецептов» и так далее для любого слова */
export function plural(count: number, [one, few, many]: readonly [string, string, string]) {
  const tens = count % 100;
  const units = count % 10;
  if (tens >= 11 && tens <= 14) {
    return many;
  }
  if (units === 1) {
    return one;
  }
  return units >= 2 && units <= 4 ? few : many;
}
