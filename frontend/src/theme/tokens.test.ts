import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { applyTheme } from "./apply";
import { BUILT_IN_THEMES, createThemeRegistry } from "./themes";
import { THEME_TOKENS, tokenVariable } from "./tokens";

/** Путь к src/index.css от этого файла: тест не зависит от папки, откуда запущен vitest */
const INDEX_CSS = resolve(dirname(fileURLToPath(import.meta.url)), "../index.css");

/** Имена цветовых токенов из блока @theme в src/index.css */
function declaredColorTokens(): ReadonlyArray<string> {
  const css = readFileSync(INDEX_CSS, "utf8");
  const theme = /@theme[^{]*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  return [...theme.matchAll(/--color-([\w-]+)\s*:/g)].map((match) => match[1] ?? "");
}

describe("токены темы", () => {
  it("совпадают с переменными @theme в index.css", () => {
    expect([...declaredColorTokens()].sort()).toEqual([...THEME_TOKENS].sort());
  });

  it("встроенные темы задают только известные токены и собираются без ошибок", () => {
    const registry = createThemeRegistry();
    BUILT_IN_THEMES.forEach(({ id, tokens = {} }) => {
      expect(THEME_TOKENS).toEqual(expect.arrayContaining(Object.keys(tokens)));
      expect(() => registry.resolve(id)).not.toThrow();
    });
  });
});

describe("applyTheme", () => {
  it("ставит токены темы на элемент и снимает те, которых в новой теме нет", () => {
    const root = document.createElement("div");
    const theme = {
      id: "night",
      name: "Ночь",
      lineage: ["night"],
      colorScheme: "dark",
      tokens: { canvas: "#000", accent: "#123456" },
      decorations: {},
    } as const;
    applyTheme(theme, root);
    expect(root.style.getPropertyValue(tokenVariable("accent"))).toBe("#123456");
    expect(root.dataset.theme).toBe("night");

    applyTheme({ ...theme, id: "day", colorScheme: "light", tokens: { canvas: "#fff" } }, root);
    expect(root.style.getPropertyValue(tokenVariable("canvas"))).toBe("#fff");
    expect(root.style.getPropertyValue(tokenVariable("accent"))).toBe("");
    expect(root.dataset.colorScheme).toBe("light");
    expect(root.dataset.theme).toBe("day");
  });
});
