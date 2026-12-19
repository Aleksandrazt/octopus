import "./newYear.css";

import type { ThemeDefinition } from "../../types";
import { OCTOPUS_THEME_ID } from "../octopus";
import { Garland } from "./Garland";
import { Ornaments } from "./Ornaments";
import { SantaHat } from "./SantaHat";
import { Snowfall } from "./Snowfall";

export const NEW_YEAR_THEME_ID = "new-year";

/**
 * Новогодняя тема: ночная синева, золотой акцент, снег, гирлянда, ёлочные шары
 * и шапка Деда Мороза на осьминоге. Цвета разделов и состояний наследует от базовой.
 * Сама включается с 15 декабря по 14 января, пока человек не выбрал тему в меню
 */
export const newYearTheme: ThemeDefinition = {
  id: NEW_YEAR_THEME_ID,
  name: "Новогодняя",
  extends: OCTOPUS_THEME_ID,
  season: { from: "12-15", to: "01-14" },
  tokens: {
    canvas: "#0d1526",
    sidebar: "#101a2e",
    panel: "#142038",
    raised: "#1b2a47",
    line: "#24365a",
    ink: "#eaf2ff",
    muted: "#9db0cc",
    faint: "#61769a",
    accent: "#f2b632",
    "on-accent": "#1d1403",
    "cover-a": "#1d4ed8",
    "cover-b": "#9f1239",
    "cover-c": "#166534",
  },
  decorations: {
    brandMark: SantaHat,
    backdrop: Snowfall,
    sidebarTop: Garland,
    homeCover: Ornaments,
  },
};
