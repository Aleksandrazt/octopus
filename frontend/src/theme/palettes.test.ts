import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { BUILT_IN_PALETTES } from "./palettes";
import { SECTION_ACCENTS, THEME_TOKENS, type ThemeToken } from "./tokens";

const INDEX_CSS = resolve(dirname(fileURLToPath(import.meta.url)), "../index.css");
const DEFAULTS = new Map(
  [...readFileSync(INDEX_CSS, "utf8").matchAll(/--color-([\w-]+):\s*(#[0-9a-f]{6});/g)].map(
    ([, name, value]) => [name, value] as const,
  ),
);

/** Относительная яркость цвета по WCAG */
function luminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: string, second: string): number {
  const [dark = 0, light = 0] = [luminance(first), luminance(second)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

const TEXT: ReadonlyArray<ThemeToken> = [
  "ink",
  "muted",
  "success",
  "warning",
  "danger",
  "info",
  "quote",
];
/** Приглушённые подписи, значки и названия разделов: порог WCAG для крупного текста и значков */
const DETAILS: ReadonlyArray<ThemeToken> = [
  "faint",
  "rating",
  ...SECTION_ACCENTS.map((id) => `section-${id}` as const),
];

describe.each(BUILT_IN_PALETTES)("цветовая схема «$name»", ({ tokens }) => {
  const color = (token: ThemeToken) => tokens[token] ?? DEFAULTS.get(token) ?? "";

  it("задаёт только известные токены", () => {
    expect(THEME_TOKENS).toEqual(expect.arrayContaining(Object.keys(tokens)));
  });

  it("читается на фоне страницы, боковой панели и карточек", () => {
    const unreadable = (["canvas", "sidebar", "panel"] as const).flatMap((surface) =>
      [...TEXT.map((token) => [token, 4.5] as const), ...DETAILS.map((t) => [t, 3] as const)]
        .map(([token, limit]) => ({
          pair: `${token} на ${surface}`,
          ratio: contrast(color(token), color(surface)),
          limit,
        }))
        .filter(({ ratio, limit }) => ratio < limit)
        .map(({ pair, ratio }) => `${pair}: ${ratio.toFixed(2)}`),
    );
    expect(unreadable).toEqual([]);
    expect(contrast(color("on-accent"), color("accent"))).toBeGreaterThan(3);
  });
});

it("схемы не повторяются", () => {
  const ids = BUILT_IN_PALETTES.map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);
});
