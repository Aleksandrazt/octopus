/**
 * Библиотека тем. Тема — описание с отличиями от родителя: токены цветов, схема
 * светлая или тёмная, украшения по местам интерфейса и сезон. Реестр собирает итог
 * по цепочке наследования, провайдер применяет его к html, а места интерфейса
 * показывают украшения через ThemeDecoration. Поверх оформления человек выбирает цветовую
 * схему: она заменяет цвета, но не украшения. Библиотека не знает о разделах и
 * компонентах приложения. Как добавить тему — в README фронтенда
 */
export { applyChosenTheme, applyTheme } from "./apply";
export {
  loadPaletteChoice,
  loadThemeChoice,
  savePaletteChoice,
  saveThemeChoice,
  themeIdForChoice,
} from "./choice";
export { useTheme, type ThemeContextValue } from "./context";
export { PALETTE_OPTIONS, SYSTEM_PALETTE, THEME_PALETTE } from "./palette";
export { BUILT_IN_PALETTES, DARK_PALETTE_ID, LIGHT_PALETTE_ID } from "./palettes";
export { isInSeason, ThemeDefinitionError, ThemeRegistry } from "./registry";
export { ThemeDecoration } from "./ThemeDecoration";
export { ThemeProvider } from "./ThemeProvider";
export {
  BUILT_IN_THEMES,
  createThemeRegistry,
  NEW_YEAR_THEME_ID,
  OCTOPUS_THEME_ID,
} from "./themes";
export {
  SECTION_ACCENTS,
  THEME_TOKENS,
  tokenVariable,
  type SectionAccent,
  type ThemeToken,
} from "./tokens";
export {
  DECORATION_SLOTS,
  type ColorScheme,
  type DecorationSlot,
  type PaletteDefinition,
  type ResolvedTheme,
  type ThemeDecorations,
  type ThemeDefinition,
  type ThemeSeason,
  type ThemeTokens,
} from "./types";
