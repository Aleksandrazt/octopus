import { describe, expect, it } from "vitest";

import { isInSeason, ThemeDefinitionError, ThemeRegistry } from "./registry";
import type { ThemeDefinition } from "./types";

const Hat = () => null;
const Snow = () => null;
const Leaves = () => null;

const BASE: ThemeDefinition = {
  id: "base",
  name: "Базовая",
  tokens: { canvas: "#000", accent: "#00f" },
};

const WINTER: ThemeDefinition = {
  id: "winter",
  name: "Зима",
  extends: "base",
  tokens: { accent: "#fff" },
  decorations: { brandMark: Hat, backdrop: Snow },
  season: { from: "12-15", to: "01-14" },
};

const LIGHT_WINTER: ThemeDefinition = {
  id: "light-winter",
  name: "Светлая зима",
  extends: "winter",
  colorScheme: "light",
  tokens: { canvas: "#eee" },
  decorations: { backdrop: null },
};

const AUTUMN: ThemeDefinition = {
  id: "autumn",
  name: "Осень",
  extends: "base",
  decorations: { backdrop: Leaves },
  season: { from: "09-01", to: "11-30" },
};

function registry(...extra: ReadonlyArray<ThemeDefinition>) {
  return new ThemeRegistry("base", [BASE, WINTER, LIGHT_WINTER, AUTUMN, ...extra]);
}

describe("ThemeRegistry.resolve", () => {
  it("наследует токены родителя и переопределяет свои", () => {
    const theme = registry().resolve("winter");
    expect(theme.tokens).toEqual({ canvas: "#000", accent: "#fff" });
    expect(theme.lineage).toEqual(["base", "winter"]);
    expect(theme.colorScheme).toBe("dark");
  });

  it("сливает всю цепочку предков, а null убирает украшение родителя", () => {
    const theme = registry().resolve("light-winter");
    expect(theme.lineage).toEqual(["base", "winter", "light-winter"]);
    expect(theme.tokens).toEqual({ canvas: "#eee", accent: "#fff" });
    expect(theme.colorScheme).toBe("light");
    expect(theme.decorations).toEqual({ brandMark: Hat });
  });

  it("не задевает родителя: у базовой темы нет украшений потомков", () => {
    expect(registry().resolve("base").decorations).toEqual({});
  });

  it("сообщает о неизвестной теме и неизвестном родителе", () => {
    expect(() => registry().resolve("summer")).toThrow(ThemeDefinitionError);
    const orphan = registry({ id: "orphan", name: "Сирота", extends: "nobody" });
    expect(() => orphan.resolve("orphan")).toThrow("Нет темы «nobody»");
  });

  it("находит цикл наследования", () => {
    const cyclic = new ThemeRegistry("a", [
      { id: "a", name: "A", extends: "b" },
      { id: "b", name: "B", extends: "a" },
    ]);
    expect(() => cyclic.resolve("a")).toThrow("Цикл наследования тем: a → b → a");
  });
});

describe("ThemeRegistry.register", () => {
  it("не даёт зарегистрировать две темы с одним id", () => {
    expect(() => registry({ id: "base", name: "Ещё одна" })).toThrow(ThemeDefinitionError);
  });

  it("отдаёт темы в порядке регистрации", () => {
    expect(
      registry()
        .list()
        .map((theme) => theme.id),
    ).toEqual(["base", "winter", "light-winter", "autumn"]);
  });
});

describe("сезонные темы", () => {
  it.each([
    [new Date(2026, 11, 15), "winter"],
    [new Date(2026, 11, 31), "winter"],
    [new Date(2027, 0, 14), "winter"],
    [new Date(2027, 0, 15), "base"],
    [new Date(2026, 9, 10), "autumn"],
    [new Date(2026, 5, 1), "base"],
  ])("на %s выбирается %s", (date, expected) => {
    expect(registry().seasonal(date)).toBe(expected);
  });

  it("сезон внутри года не захватывает соседние месяцы", () => {
    const season = { from: "09-01", to: "11-30" };
    expect(isInSeason(season, new Date(2026, 7, 31))).toBe(false);
    expect(isInSeason(season, new Date(2026, 8, 1))).toBe(true);
    expect(isInSeason(season, new Date(2026, 11, 1))).toBe(false);
  });
});
