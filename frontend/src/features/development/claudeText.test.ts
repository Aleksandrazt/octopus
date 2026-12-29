import { describe, expect, it } from "vitest";

import { cleanForClaude } from "./claudeText";

describe("очистка текста для Claude", () => {
  it.each([
    ["@Иван Петров, посмотри", "Иван Петров, посмотри"],
    ["Привет, @ivan и (@petr)", "Привет, ivan и (petr)"],
    ["строка\n@src/app.ts", "строка\nsrc/app.ts"],
    ["**@Иван**", "**Иван**"],
    ["@@all", "all"],
    ["\u200B@ivan", "ivan"],
  ])("убирает собачку в начале слова: %j", (source, expected) => {
    expect(cleanForClaude(source)).toBe(expected);
  });

  it.each([
    "ivan@example.com",
    "https://example.com/@ivan",
    "git@example.com:web.git",
    "5 @ 10",
    "http://user:@host/",
    "https://example.com/?a=1,@b",
    "`npm i @scope/pkg`",
  ])("не трогает собачку вне упоминания: %s", (text) => {
    expect(cleanForClaude(text)).toBe(text);
  });

  it.each([
    "```\n@Injectable()\nnpm i @scope/pkg\n```",
    "> ```\n> @Injectable()\n> ```",
    "- ```\n@Injectable()\n```",
  ])("сохраняет собачек в блоке кода и убирает вокруг него: %j", (code) => {
    expect(cleanForClaude(`@ivan\n${code}\n@petr`)).toBe(`ivan\n${code}\npetr`);
  });

  it("не считает кодом текст после незакрытого блока", () => {
    expect(cleanForClaude("```\n@ivan")).toBe("```\nivan");
  });

  it("убирает управляющие и невидимые символы, сохраняя строки и отступы", () => {
    expect(cleanForClaude("а\u0000б\u001B\u00AD\u202E\uFEFF\r\n\tв\u00A0г\rд")).toBe(
      "аб\n\tв г\nд",
    );
  });

  it("сохраняет разметку, хештеги и составные эмодзи", () => {
    const text = "# План\n\n- `a_b` #101 👩\u200D💻";
    expect(cleanForClaude(text)).toBe(text);
  });
});
