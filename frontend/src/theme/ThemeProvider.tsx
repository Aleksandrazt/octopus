import {
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";

import { applyTheme } from "./apply";
import {
  loadPaletteChoice,
  loadThemeChoice,
  savePaletteChoice,
  saveThemeChoice,
  themeIdForChoice,
} from "./choice";
import { ThemeContext, type ThemeContextValue } from "./context";
import {
  paletteIdForChoice,
  subscribeToSystemScheme,
  systemColorScheme,
  withPalette,
} from "./palette";
import type { ThemeRegistry } from "./registry";
import { ThemeDecoration } from "./ThemeDecoration";

interface ThemeProviderProps {
  readonly registry: ThemeRegistry;
  readonly children: ReactNode;
  /** Дата для темы по умолчанию, пока человек не выбрал свою; тесты задают свою */
  readonly now?: Date;
}

/**
 * Держит выбор темы и цветовой схемы, применяет их к html и показывает фоновое украшение темы.
 * Пока тема не выбрана, показывает тему по дате; выбор переживает перезагрузку страницы
 */
export function ThemeProvider({ registry, children, now }: ThemeProviderProps) {
  const [choice, setChoice] = useState(loadThemeChoice);
  // Дата берётся при открытии приложения: сезон не меняется посреди работы
  const [today] = useState(() => now ?? new Date());
  const themeId = themeIdForChoice(registry, choice, today);
  const [paletteChoice, setPaletteChoice] = useState(loadPaletteChoice);
  const paletteId = paletteIdForChoice(paletteChoice);
  const system = useSyncExternalStore(subscribeToSystemScheme, systemColorScheme);
  const theme = useMemo(
    () => withPalette(registry.resolve(themeId), paletteId, system),
    [registry, themeId, paletteId, system],
  );

  // До отрисовки: иначе первый кадр мелькнёт цветами темы по умолчанию
  useLayoutEffect(() => applyTheme(theme, document.documentElement), [theme]);

  const setTheme = useCallback((next: string) => {
    saveThemeChoice(next);
    setChoice(next);
  }, []);

  const setPalette = useCallback((next: string) => {
    savePaletteChoice(next);
    setPaletteChoice(next);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({ theme, themes: registry.list(), setTheme, paletteId, setPalette }),
    [theme, registry, setTheme, paletteId, setPalette],
  );

  return (
    <ThemeContext.Provider value={value}>
      {children}
      <ThemeDecoration slot="backdrop" />
    </ThemeContext.Provider>
  );
}
