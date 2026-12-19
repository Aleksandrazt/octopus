import type { ThemeDefinition } from "../types";

export const OCTOPUS_THEME_ID = "octopus";

/**
 * Базовая тема: графитовый фон и яркие акценты разделов. Её значения — блок @theme
 * в src/index.css, поэтому своих токенов у неё нет. Остальные темы наследуют её
 */
export const octopusTheme: ThemeDefinition = {
  id: OCTOPUS_THEME_ID,
  name: "Осьминог",
  colorScheme: "dark",
};
