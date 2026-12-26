import type { ComponentType } from "react";

import type { ThemeToken } from "./tokens";

/**
 * Места интерфейса, куда тема может добавить украшение. Хозяин места ставит
 * <ThemeDecoration slot="…" />, а тема отдаёт компонент; без украшения место пусто
 */
export interface DecorationSlots {
  /** Поверх знака «Осьминога»: шапка, рожки, корона. Знак — опорный блок с position: relative */
  readonly brandMark: true;
  /** Фон за содержимым приложения, виден на свободных местах: снег, листопад, звёзды */
  readonly backdrop: true;
  /** Верх боковой панели: гирлянда, флажки */
  readonly sidebarTop: true;
  /** Обложка главной страницы, поверх её цветных пятен */
  readonly homeCover: true;
}

export type DecorationSlot = keyof DecorationSlots;

export const DECORATION_SLOTS = [
  "brandMark",
  "backdrop",
  "sidebarTop",
  "homeCover",
] as const satisfies ReadonlyArray<DecorationSlot>;

/**
 * Украшения темы. Неуказанное место наследуется от родительской темы,
 * а null убирает украшение родителя
 */
export type ThemeDecorations = Partial<Record<DecorationSlot, ComponentType | null>>;

export type ColorScheme = "dark" | "light";

export type ThemeTokens = Readonly<Partial<Record<ThemeToken, string>>>;

/** Даты сезона в виде «ММ-ДД»; сезон может переходить через Новый год: 12-15 … 01-14 */
export interface ThemeSeason {
  readonly from: string;
  readonly to: string;
}

/** Описание темы. Тема хранит только отличия от родителя, остальное наследует */
export interface ThemeDefinition {
  readonly id: string;
  readonly name: string;
  /** Родительская тема; без него тема строится от значений по умолчанию из src/index.css */
  readonly extends?: string;
  readonly colorScheme?: ColorScheme;
  readonly tokens?: ThemeTokens;
  readonly decorations?: ThemeDecorations;
  /** В эти даты тема включается сама, пока человек не выбрал тему в меню */
  readonly season?: ThemeSeason;
}

/** Цветовая схема: второй уровень выбора, перекрашивает любое оформление */
export interface PaletteDefinition {
  readonly id: string;
  readonly name: string;
  readonly colorScheme: ColorScheme;
  readonly tokens: ThemeTokens;
}

/** Тема со всей цепочкой предков: токены и украшения уже слиты */
export interface ResolvedTheme {
  readonly id: string;
  readonly name: string;
  /** Цепочка от корня к теме: ["octopus", "new-year"] */
  readonly lineage: ReadonlyArray<string>;
  readonly colorScheme: ColorScheme;
  readonly tokens: ThemeTokens;
  readonly decorations: Readonly<Partial<Record<DecorationSlot, ComponentType>>>;
}
