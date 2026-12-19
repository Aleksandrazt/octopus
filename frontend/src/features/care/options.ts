import { WEEKDAYS } from "@/lib/weekdays";

import type { CarePeriod, MedicineKind, Product } from "./api";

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

/**
 * Названия средств для подсказок в шагах: сначала те, что сейчас в ходу, без повторов.
 * Шаг остаётся свободным текстом, поэтому средство не обязано быть в библиотеке
 */
export function productTitles(products: ReadonlyArray<Product>): string[] {
  const ordered = [
    ...products.filter(({ inUse }) => inUse),
    ...products.filter(({ inUse }) => !inUse),
  ];
  return [...new Set(ordered.map(({ title }) => title))];
}
