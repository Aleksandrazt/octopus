import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

/** Ачивка в формате ReadAchievement из services/achievements/schema/achievement.py */
export interface MockAchievement {
  id_: string;
  source: string;
  unlocked: boolean;
  unlocked_on: string | null;
  title: string | null;
  description: string | null;
  icon: string | null;
}

let counter = 0;

/** Полученная ачивка раздела */
export function unlockedAchievement(
  source: string,
  title: string,
  unlockedOn: string,
): MockAchievement {
  counter += 1;
  return {
    id_: `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`,
    source,
    unlocked: true,
    unlocked_on: unlockedOn,
    title,
    description: `Описание: ${title}`,
    icon: "🏅",
  };
}

/** Закрытая ачивка раздела: без названия, условия и значка */
export function secretAchievement(source: string): MockAchievement {
  counter += 1;
  return {
    id_: `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`,
    source,
    unlocked: false,
    unlocked_on: null,
    title: null,
    description: null,
    icon: null,
  };
}

let board: MockAchievement[] = [];
/** Ачивки, которые откроет следующий опрос, и разделы, которые на нём не ответят */
let pending: MockAchievement[] = [];
let silent: string[] = [];

/** Подготовить ачивки страницы, следующий опрос и молчащие разделы */
export function resetAchievements(
  items: MockAchievement[] = [
    unlockedAchievement("diary", "Дорогой дневник", "2026-12-01"),
    secretAchievement("tracker"),
    secretAchievement("tracker"),
  ],
  nextUnlocked: MockAchievement[] = [],
  unreachable: string[] = [],
): void {
  board = [...items];
  pending = [...nextUnlocked];
  silent = [...unreachable];
}

// Режим mock и первый тест сразу видят обычный набор ачивок
resetAchievements();

const url = (path: string) => apiUrl(`/achievements${path}`);

/** Поддельный Achievements API; форматы ответов совпадают с services/achievements/main.py */
export const achievementsHandlers = [
  http.get(url(""), () =>
    HttpResponse.json({
      unlocked: board.filter((item) => item.unlocked).length,
      total: board.length,
      items: board,
    }),
  ),
  http.post(url("/sync"), () => {
    const unlocked = pending;
    board = [...unlocked, ...board];
    pending = [];
    return HttpResponse.json({ unlocked, unreachable: silent });
  }),
];
