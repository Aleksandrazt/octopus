/**
 * Названия разделов, чьи ачивки собирает сервис; совпадают с SOURCE_TITLES в
 * services/achievements/unlock_policy.py. Незнакомый раздел показывается как есть
 */
const SECTION_TITLES: Readonly<Record<string, string>> = {
  diary: "Дневник",
  tracker: "Трекер",
  notes: "Заметки",
  publications: "Публикации",
  planner: "План дня",
  museum: "Личный музей",
  care: "Здоровье и уход",
  wishlist: "Покупки",
  roadmap: "Командный центр",
};

export function sectionTitle(source: string): string {
  return SECTION_TITLES[source] ?? source;
}

/** Склонение «ачивка» по числу: 1 ачивка, 2 ачивки, 5 ачивок */
export function achievementsWord(count: number): string {
  const tens = count % 100;
  const units = count % 10;
  if (tens >= 11 && tens <= 14) {
    return "ачивок";
  }
  if (units === 1) {
    return "ачивка";
  }
  return units >= 2 && units <= 4 ? "ачивки" : "ачивок";
}
