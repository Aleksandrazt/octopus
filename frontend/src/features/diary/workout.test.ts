import { describe, expect, it } from "vitest";

import { column, entry, field, template } from "./testFixtures";
import {
  exerciseProgress,
  exercisesByGroup,
  metricChange,
  metricPoints,
  sorenessByDate,
  VOLUME,
} from "./workout";

const exercises = field({
  id: "ex",
  label: "Упражнения",
  kind: "list",
  groupBy: "g",
  columns: [
    column({ id: "name", label: "Упражнение", kind: "text" }),
    column({ id: "g", label: "Группа", kind: "choice", options: ["Ноги", "Пресс"] }),
    column({ id: "sets", label: "Подходы", kind: "number" }),
    column({ id: "reps", label: "Повторы", kind: "number" }),
    column({ id: "kg", label: "Вес", kind: "number", unit: "кг" }),
  ],
});
const soreness = {
  ...template([
    field({ id: "legs", label: "ноги", kind: "choice", options: ["нет", "лёгкая", "сильная"] }),
    field({ id: "abs", label: "Пресс", kind: "choice", options: ["нет", "есть"] }),
  ]),
  id: "sore",
};

const workouts = [
  entry("2026-12-01", {
    ex: [
      { name: "Присед", g: "Ноги", sets: 4, reps: 8, kg: 40 },
      { name: "Скручивания", g: "Пресс", sets: 3, reps: 12 },
    ],
  }),
  entry("2026-12-04", {
    ex: [
      // Два ряда одного упражнения за день: вес — лучший, объём — сумма
      // Название берётся из последней тренировки без пробелов по краям
      { name: "Присед ", g: "Ноги", sets: 2, reps: 8, kg: 45 },
      { name: "присед", g: "Ноги", sets: 2, reps: 6, kg: 50 },
      { name: "Скручивания", g: "Пресс", sets: 3, reps: 15 },
      { name: "  ", sets: 1 },
    ],
  }),
];

describe("сравнение упражнений", () => {
  it("сравнивает и упражнения без веса: по повторам и объёму", () => {
    const [squat, crunches] = exerciseProgress(exercises, workouts);
    if (!squat || !crunches) {
      throw new Error("Нет упражнений");
    }
    expect(squat.name).toBe("Присед");
    expect(squat?.primary).toBe("kg");
    expect(metricPoints(squat, "kg").map(({ value }) => value)).toEqual([40, 50]);
    // Подходы из нескольких строк за день складываются, повторы — лучшие
    expect(metricPoints(squat, "sets").map(({ value }) => value)).toEqual([4, 4]);
    expect(metricPoints(squat, "reps").map(({ value }) => value)).toEqual([8, 8]);
    expect(metricPoints(squat, VOLUME).map(({ value }) => value)).toEqual([
      4 * 8 * 40,
      2 * 8 * 45 + 2 * 6 * 50,
    ]);
    expect(crunches?.primary).toBe(VOLUME);
    expect(crunches?.metrics.map(({ key }) => key)).toEqual(["sets", "reps", VOLUME]);
    expect(metricPoints(crunches, "reps").map(({ value }) => value)).toEqual([12, 15]);
    expect(crunches?.metrics.at(-1)?.label).toBe("Объём: подходы × повторы × вес");
  });

  it("считает изменение к прошлой и к первой тренировке", () => {
    const points = [40, 45, 42.5].map((value, index) => ({ date: `2026-12-0${index + 1}`, value }));
    expect(metricChange(points)).toEqual({ sincePrevious: -2.5, sinceFirst: 2.5 });
    expect(metricChange(points.slice(0, 1))).toEqual({ sincePrevious: null, sinceFirst: null });
  });

  it("подтягивает крепатуру группы мышц за следующие дни до следующей тренировки", () => {
    const sore = sorenessByDate(soreness, [
      entry("2026-12-02", { legs: "сильная", abs: "есть" }),
      // Отметка в день следующей тренировки относится к прошлой, позже — уже нет
      entry("2026-12-06", { legs: "нет", abs: "неизвестно" }),
    ]);
    const [squat, crunches] = exerciseProgress(exercises, workouts, sore);
    expect(squat?.sessions.map(({ soreness: s }) => s)).toEqual([
      { label: "сильная", level: "strong" },
      { label: "нет", level: "none" },
    ]);
    // Из двух вариантов «есть» — умеренная, неизвестный вариант пропускается
    expect(crunches?.sessions.map(({ soreness: s }) => s)).toEqual([
      { label: "есть", level: "moderate" },
      null,
    ]);
  });

  it("группирует упражнения по вариантам группы", () => {
    const list = exerciseProgress(exercises, [
      entry("2026-12-01", { ex: [{ name: "Планка" }, { name: "Скручивания", g: "Пресс" }] }),
    ]);
    expect(
      exercisesByGroup(exercises, list).map(({ name, exercises: items }) => [
        name,
        items.map(({ name: title }) => title),
      ]),
    ).toEqual([
      ["Пресс", ["Скручивания"]],
      ["", ["Планка"]],
    ]);
    expect(exerciseProgress({ ...exercises, columns: [] }, workouts)).toEqual([]);
  });
});
