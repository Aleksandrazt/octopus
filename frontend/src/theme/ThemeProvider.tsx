import { type ReactNode, useCallback, useLayoutEffect, useMemo, useState } from "react";

import { applyTheme } from "./apply";
import { loadThemeChoice, saveThemeChoice, themeIdForChoice } from "./choice";
import { ThemeContext, type ThemeContextValue } from "./context";
import type { ThemeRegistry } from "./registry";
import { ThemeDecoration } from "./ThemeDecoration";

interface ThemeProviderProps {
  readonly registry: ThemeRegistry;
  readonly children: ReactNode;
  /** Дата для темы по умолчанию, пока человек не выбрал свою; тесты задают свою */
  readonly now?: Date;
}

/**
 * Держит выбор темы, применяет её к html и показывает фоновое украшение темы.
 * Пока тема не выбрана, показывает тему по дате; выбор переживает перезагрузку страницы
 */
export function ThemeProvider({ registry, children, now }: ThemeProviderProps) {
  const [choice, setChoice] = useState(loadThemeChoice);
  // Дата берётся при открытии приложения: сезон не меняется посреди работы
  const [today] = useState(() => now ?? new Date());
  const themeId = themeIdForChoice(registry, choice, today);
  const theme = useMemo(() => registry.resolve(themeId), [registry, themeId]);

  // До отрисовки: иначе первый кадр мелькнёт цветами темы по умолчанию
  useLayoutEffect(() => applyTheme(theme, document.documentElement), [theme]);

  const setTheme = useCallback((next: string) => {
    saveThemeChoice(next);
    setChoice(next);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({ theme, themes: registry.list(), setTheme }),
    [theme, registry, setTheme],
  );

  return (
    <ThemeContext.Provider value={value}>
      {children}
      <ThemeDecoration slot="backdrop" />
    </ThemeContext.Provider>
  );
}
