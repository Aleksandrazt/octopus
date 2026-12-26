import { createContext, useContext } from "react";

import { THEME_PALETTE } from "./palette";
import type { ResolvedTheme, ThemeDefinition } from "./types";

export interface ThemeContextValue {
  /** Тема, которая показана сейчас */
  readonly theme: ResolvedTheme;
  /** Темы для выбора */
  readonly themes: ReadonlyArray<ThemeDefinition>;
  /** Выбрать тему и запомнить выбор */
  readonly setTheme: (themeId: string) => void;
  /** Выбранная цветовая схема: id из PALETTE_OPTIONS */
  readonly paletteId: string;
  /** Выбрать цветовую схему и запомнить выбор */
  readonly setPalette: (paletteId: string) => void;
}

/** Без провайдера — значения по умолчанию из src/index.css и никаких украшений */
const DEFAULT_THEME: ResolvedTheme = {
  id: "default",
  name: "По умолчанию",
  lineage: [],
  colorScheme: "dark",
  tokens: {},
  decorations: {},
};

export const ThemeContext = createContext<ThemeContextValue>({
  theme: DEFAULT_THEME,
  themes: [],
  setTheme: () => undefined,
  paletteId: THEME_PALETTE,
  setPalette: () => undefined,
});

/** Текущая тема и смена выбора */
export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
