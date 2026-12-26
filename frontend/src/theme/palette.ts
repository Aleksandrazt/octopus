import { BUILT_IN_PALETTES, DARK_PALETTE_ID, LIGHT_PALETTE_ID } from "./palettes";
import type { ColorScheme, ResolvedTheme } from "./types";

/** Цвета самого оформления: выбор по умолчанию */
export const THEME_PALETTE = "theme";
/** Светлая или тёмная схема вслед за настройкой Windows или телефона */
export const SYSTEM_PALETTE = "system";

/** Варианты меню: два особых и все встроенные схемы */
export const PALETTE_OPTIONS: ReadonlyArray<{ readonly id: string; readonly name: string }> = [
  { id: THEME_PALETTE, name: "Как в оформлении" },
  { id: SYSTEM_PALETTE, name: "Как в системе" },
  ...BUILT_IN_PALETTES,
];

const DARK_QUERY = "(prefers-color-scheme: dark)";

/** Условие браузера о тёмной схеме; в окружении без matchMedia, например в тестах, его нет */
function darkQuery(): MediaQueryList | null {
  return typeof window.matchMedia === "function" ? window.matchMedia(DARK_QUERY) : null;
}

export function systemColorScheme(): ColorScheme {
  return (darkQuery()?.matches ?? true) ? "dark" : "light";
}

/** Сообщать о смене схемы системы, например по расписанию вечером */
export function subscribeToSystemScheme(onChange: () => void): () => void {
  const query = darkQuery();
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}

/** Вариант, который действует: незнакомый или невыбранный — цвета оформления */
export function paletteIdForChoice(choice: string | null): string {
  return PALETTE_OPTIONS.some(({ id }) => id === choice) && choice !== null
    ? choice
    : THEME_PALETTE;
}

/** Перекрасить оформление выбранной схемой; украшения остаются от оформления */
export function withPalette(
  theme: ResolvedTheme,
  paletteId: string,
  system: ColorScheme,
): ResolvedTheme {
  const systemId = system === "dark" ? DARK_PALETTE_ID : LIGHT_PALETTE_ID;
  const wanted = paletteId === SYSTEM_PALETTE ? systemId : paletteId;
  const palette = BUILT_IN_PALETTES.find(({ id }) => id === wanted);
  return palette ? { ...theme, colorScheme: palette.colorScheme, tokens: palette.tokens } : theme;
}
