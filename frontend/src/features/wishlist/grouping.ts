import type { Wish } from "./api";

export const NO_CATEGORY = "Без категории";
export const NO_PRICE = "Без цены";

export interface WishGroup {
  readonly title: string;
  readonly wishes: Wish[];
}

/** Подряд идущие покупки с одинаковым заголовком; список уже отсортирован сервисом */
function groupBy(wishes: ReadonlyArray<Wish>, titleOf: (wish: Wish) => string): WishGroup[] {
  const groups: WishGroup[] = [];
  for (const wish of wishes) {
    const title = titleOf(wish);
    const last = groups.at(-1);
    if (last?.title === title) {
      last.wishes.push(wish);
    } else {
      groups.push({ title, wishes: [wish] });
    }
  }
  return groups;
}

export function groupByCategory(wishes: ReadonlyArray<Wish>): WishGroup[] {
  return groupBy(wishes, (wish) => wish.category ?? NO_CATEGORY);
}

const currencyNames = new Intl.DisplayNames("ru", { type: "currency" });

/** Название валюты для заголовка группы: «российский рубль», а для неизвестного кода — сам код */
export function currencyName(code: string): string {
  try {
    return currencyNames.of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * Группы валют при сортировке по цене: сервис не сравнивает цены разных валют
 * и сортирует сначала по валюте, а внутри неё по цене
 */
export function groupByCurrency(wishes: ReadonlyArray<Wish>): WishGroup[] {
  return groupBy(wishes, (wish) =>
    wish.price === null || wish.currency === null ? NO_PRICE : currencyName(wish.currency),
  );
}
