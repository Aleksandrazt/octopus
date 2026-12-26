import type { ThemeRegistry } from "./registry";

const THEME_KEY = "octopus.theme";
const PALETTE_KEY = "octopus.palette";

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Без доступа к хранилищу выбор живёт до перезагрузки страницы
  }
}

/** Тема, которую человек выбрал сам; null — ещё не выбирал или хранилище недоступно */
export function loadThemeChoice(): string | null {
  return load(THEME_KEY);
}

export function saveThemeChoice(themeId: string): void {
  save(THEME_KEY, themeId);
}

/** Цветовая схема, которую человек выбрал сам; null — ещё не выбирал */
export function loadPaletteChoice(): string | null {
  return load(PALETTE_KEY);
}

export function savePaletteChoice(paletteId: string): void {
  save(PALETTE_KEY, paletteId);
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
