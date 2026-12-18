import { describe, expect, it } from "vitest";

import { PLAN_TITLE_LENGTH, recipePlanTitle } from "./hooks";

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
