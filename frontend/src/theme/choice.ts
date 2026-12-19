import type { ThemeRegistry } from "./registry";

const STORAGE_KEY = "octopus.theme";

/** Тема, которую человек выбрал сам; null — ещё не выбирал или хранилище недоступно */
export function loadThemeChoice(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function saveThemeChoice(themeId: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, themeId);
  } catch {
    // Без доступа к хранилищу выбор живёт до перезагрузки страницы
  }
}

/**
 * Какую тему показать: выбранную, а если её нет или такой темы больше нет — тему
 * по дате (в праздники новогоднюю), иначе базовую
 */
export function themeIdForChoice(
  registry: ThemeRegistry,
  choice: string | null,
  now: Date,
): string {
  return choice !== null && registry.has(choice) ? choice : registry.seasonal(now);
}
