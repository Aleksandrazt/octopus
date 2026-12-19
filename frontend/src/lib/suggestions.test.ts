import { describe, expect, it } from "vitest";

import { matchSuggestions } from "./suggestions";

const DIRECTORS = ["Андрей Тарковский", "Никита Михалков", "Алексей Балабанов", "Ёрген Лет"];

describe("подсказки при вводе", () => {
  it("находит введённое в любом месте строки без учёта регистра", () => {
    expect(matchSuggestions("КОВ", DIRECTORS)).toEqual(["Андрей Тарковский", "Никита Михалков"]);
  });

  it("ставит вперёд то, что начинается с ввода, и не различает «е» и «ё»", () => {
    expect(matchSuggestions("ал", DIRECTORS)).toEqual(["Алексей Балабанов", "Никита Михалков"]);
    expect(matchSuggestions("ерген", DIRECTORS)).toEqual(["Ёрген Лет"]);
  });

  it("не подсказывает уже введённое целиком и ограничивает длину списка", () => {
    expect(matchSuggestions(" никита михалков ", DIRECTORS)).toEqual([]);
    expect(matchSuggestions("", DIRECTORS, 2)).toEqual(["Андрей Тарковский", "Никита Михалков"]);
  });
});
