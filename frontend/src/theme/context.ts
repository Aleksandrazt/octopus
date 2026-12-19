import { createContext, useContext } from "react";

import type { ResolvedTheme, ThemeDefinition } from "./types";

export interface ThemeContextValue {
  /** Тема, которая показана сейчас */
  readonly theme: ResolvedTheme;
  /** Темы для выбора */
  readonly themes: ReadonlyArray<ThemeDefinition>;
  /** Выбрать тему и запомнить выбор */
  readonly setTheme: (themeId: string) => void;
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
});

/** Текущая тема и смена выбора */
export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
