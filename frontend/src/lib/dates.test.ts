import { describe, expect, it } from "vitest";

import {
  formatDay,
  monthGrid,
  parseIsoDate,
  parseMonth,
  toIsoDate,
  toIsoMonth,
  weekdayLabels,
  yearAgo,
  yearsAgoLabel,
  yearsBetween,
} from "./dates";

/** Дата из строки для проверок; несуществующая дата — ошибка самого теста */
function day(value: string): Date {
  const date = parseIsoDate(value);
  if (!date) {
    throw new Error(`Нет даты ${value}`);
  }
  return date;
}

describe("даты дневника", () => {
  it("разбирает дату из адреса и отвергает несуществующую", () => {
    expect(toIsoDate(day("2026-02-28"))).toBe("2026-02-28");
    expect(parseIsoDate("2026-02-30")).toBeNull();
    expect(parseIsoDate("15.12.2026")).toBeNull();
    expect(parseIsoDate(undefined)).toBeNull();
  });

  it("берёт месяц из адреса или текущий месяц", () => {
    expect(toIsoMonth(parseMonth("2025-07"))).toBe("2025-07");
    expect(toIsoMonth(parseMonth("2025-13"))).toBe(toIsoMonth(new Date()));
    expect(toIsoMonth(parseMonth(null))).toBe(toIsoMonth(new Date()));
  });

  it("строит сетку месяца с понедельника по воскресенье", () => {
    const grid = monthGrid(parseMonth("2026-12"));
    expect(grid).toHaveLength(35);
    const days = grid.map(toIsoDate);
    expect(days.at(0)).toBe("2026-11-30");
    expect(days.at(-1)).toBe("2027-01-03");
    expect(weekdayLabels()[0]).toBe("пн");
  });

  it("переходит на год назад и считает прошедшие годы", () => {
    expect(toIsoDate(yearAgo(day("2028-02-29")))).toBe("2027-02-28");
    expect(yearsBetween("2024-12-15", "2026-12-15")).toBe(2);
  });

  it("склоняет «год» по числу", () => {
    expect([1, 2, 5, 11, 21, 22, 112].map(yearsAgoLabel)).toEqual([
      "1 год назад",
      "2 года назад",
      "5 лет назад",
      "11 лет назад",
      "21 год назад",
      "22 года назад",
      "112 лет назад",
    ]);
  });

  it("пишет день по-русски с днём недели, год — только для другого года", () => {
    const now = day("2026-12-19");
    expect(formatDay(day("2026-12-15"), now)).toBe("Вторник, 15 декабря");
    expect(formatDay(day("2025-12-15"), now)).toBe("Понедельник, 15 декабря 2025");
    expect(formatDay(day("2027-01-01"), now)).toBe("Пятница, 1 января 2027");
  });
});
