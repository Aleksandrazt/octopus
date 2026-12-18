import { describe, expect, it } from "vitest";

import { PLAN_TITLE_LENGTH, recipePlanTitle } from "./hooks";
import { plural } from "./options";

describe("название рецепта в плане дня", () => {
  it("короткое название не меняется", () => {
    expect(recipePlanTitle({ title: "Сырники" })).toBe("Приготовить «Сырники»");
  });

  it("длинное название обрезается по длине поля дела", () => {
    const title = recipePlanTitle({ title: "а".repeat(200) });

    expect(title).toHaveLength(PLAN_TITLE_LENGTH);
    expect(title.startsWith("Приготовить «ааа")).toBe(true);
    expect(title.endsWith("…")).toBe(true);
  });
});

describe("plural", () => {
  it("склоняет слово по числу", () => {
    const words = ["рецепт", "рецепта", "рецептов"] as const;
    expect([1, 3, 5, 11, 21, 112].map((count) => plural(count, words))).toEqual([
      "рецепт",
      "рецепта",
      "рецептов",
      "рецептов",
      "рецепт",
      "рецептов",
    ]);
  });
});
