import { loadPaletteChoice, loadThemeChoice, themeIdForChoice } from "./choice";
import { paletteIdForChoice, systemColorScheme, withPalette } from "./palette";
import type { ThemeRegistry } from "./registry";
import { THEME_TOKENS, tokenVariable } from "./tokens";
import type { ResolvedTheme } from "./types";

/**
 * Применить тему к элементу (обычно html): токены темы ложатся поверх значений
 * по умолчанию из src/index.css, а токены, которых в теме нет, возвращаются к ним
 */
export function applyTheme(theme: ResolvedTheme, root: HTMLElement): void {
  THEME_TOKENS.forEach((token) => {
    const value = theme.tokens[token];
    if (value === undefined) {
      root.style.removeProperty(tokenVariable(token));
    } else {
      root.style.setProperty(tokenVariable(token), value);
    }
  });
  root.dataset.colorScheme = theme.colorScheme;
  root.dataset.theme = theme.id;
}

/**
 * Применить выбранную тему (или тему по дате) с её цветовой схемой до отрисовки React: иначе, пока грузится
 * приложение, страница показывает цвета темы по умолчанию и потом меняет их
 */
export function applyChosenTheme(
  registry: ThemeRegistry,
  root: HTMLElement,
  now: Date = new Date(),
): void {
  const theme = registry.resolve(themeIdForChoice(registry, loadThemeChoice(), now));
  const paletteId = paletteIdForChoice(loadPaletteChoice());
  applyTheme(withPalette(theme, paletteId, systemColorScheme()), root);
}
