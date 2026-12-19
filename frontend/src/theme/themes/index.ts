import { ThemeRegistry } from "../registry";
import type { ThemeDefinition } from "../types";
import { newYearTheme } from "./newYear";
import { OCTOPUS_THEME_ID, octopusTheme } from "./octopus";

/** Темы приложения в порядке списка выбора. Новая тема — папка рядом и строка здесь */
export const BUILT_IN_THEMES: ReadonlyArray<ThemeDefinition> = [octopusTheme, newYearTheme];

/** Реестр тем приложения; без сохранённого выбора и вне сезонов — «Осьминог» */
export function createThemeRegistry(): ThemeRegistry {
  return new ThemeRegistry(OCTOPUS_THEME_ID, BUILT_IN_THEMES);
}

export { NEW_YEAR_THEME_ID } from "./newYear";
export { OCTOPUS_THEME_ID } from "./octopus";
