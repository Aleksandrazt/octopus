import { describe, expect, it } from "vitest";

import type { Entry, Template, TemplateField } from "./api";
import {
  changeLabel,
  formatValue,
  inputsFromValues,
  parseNumber,
  progressSeries,
  quoteOf,
  sameInputs,
  titleFieldIds,
  titleFromPattern,
  titleMode,
  unknownTitleFields,
  valuesFromInputs,
} from "./templates";

const weight: TemplateField = { id: "w", label: "Вес", kind: "number", unit: "кг", columns: null };
const note: TemplateField = { id: "n", label: "Заметка", kind: "text", unit: null, columns: null };
const exercises: TemplateField = {
  id: "ex",
  label: "Упражнения",
  kind: "list",
  unit: null,
  columns: [
    { id: "name", label: "Упражнение", kind: "text", unit: null },
    { id: "reps", label: "Повторы", kind: "number", unit: null },
    { id: "kg", label: "Вес", kind: "number", unit: "кг" },
  ],
};

function template(fields: TemplateField[], display: Template["display"] = "default"): Template {
  return {
    id: "t",
    name: "Шаблон",
    fields,
    showInMemories: false,
    requiredMedia: null,
    display,
    titlePattern: null,
  };
}

function entry(date: string, values: Entry["values"], text: string | null = null): Entry {
  const now = new Date();
  return {
    id: date,
    date,
    title: null,
    text,
    templateId: "t",
    values,
    photos: [],
    createdAt: now,
    updatedAt: now,
  };
}

describe("значения полей шаблона", () => {
  it("читает числа с запятой и пробелами и отклоняет не числа", () => {
    expect(parseNumber(" 1 250,5 ")).toBe(1250.5);
    expect(parseNumber("")).toBeNull();
    expect(parseNumber("12кг")).toBeNull();
  });

  it("показывает числа с единицей, текст и строки списка", () => {
    expect(formatValue(weight, 61.5)).toBe("61,5 кг");
    expect(formatValue({ ...weight, unit: null }, 3)).toBe("3");
    expect(formatValue(note, "бодро")).toBe("бодро");
    expect(formatValue(exercises, [{ name: "Присед", reps: 8, kg: 50 }, { name: "Планка" }])).toBe(
      "Присед · 8 · 50 кг; Планка",
    );
    expect(formatValue({ ...exercises, columns: null }, [{ name: "Присед" }])).toBe("");
  });

  it("переводит значения в строки формы и обратно", () => {
    const fields = [weight, note, exercises];
    const inputs = inputsFromValues(fields, {
      w: 61.5,
      ex: [{ name: "Присед", kg: 47.5 }],
      n: ["не текст"] as never,
    });
    // Дробная часть через запятую, как при вводе
    expect(inputs).toEqual({ w: "61,5", n: "", ex: [{ name: "Присед", kg: "47,5" }] });
    expect(inputsFromValues([exercises], { ex: "строка" })).toEqual({ ex: [] });

    const parsed = valuesFromInputs(fields, {
      w: "60,5",
      n: "  ",
      ex: [{ name: "Тяга", reps: "x" }, {}, { name: "Жим", kg: "30" }],
    });
    expect(parsed.values).toEqual({ w: 60.5, ex: [{ name: "Тяга" }, { name: "Жим", kg: 30 }] });
    expect(parsed.invalid).toEqual(["Упражнения: Повторы"]);
    expect(valuesFromInputs([weight, exercises], { w: "abc", ex: "" })).toEqual({
      values: {},
      invalid: ["Вес"],
    });
    expect(valuesFromInputs([weight], { w: [] })).toEqual({ values: {}, invalid: [] });
  });

  it("сравнивает формы без учёта пробелов и пустых значений", () => {
    expect(sameInputs({ w: " 61 ", ex: [] }, { w: "61" })).toBe(true);
    expect(sameInputs({ ex: [{ name: "Присед" }] }, { ex: [{ name: "Присед " }] })).toBe(true);
    expect(sameInputs({ w: "61" }, { w: "62" })).toBe(false);
  });
});

describe("динамика и цитаты", () => {
  it("строит графики числовых полей и упражнений с лучшим подходом за день", () => {
    const entries = [
      entry("2026-01-01", {
        w: 63,
        ex: [
          { name: "Присед", kg: 40 },
          { name: "Присед", kg: 45 },
        ],
      }),
      entry("2026-01-08", { w: "нет" as never, ex: [{ name: "Жим", kg: 20 }, { reps: 5 }] }),
      entry("2026-01-15", { w: 61 }),
    ];
    const series = progressSeries(template([weight, note, exercises]), entries);
    expect(series.map(({ label, points }) => [label, points.map(({ value }) => value)])).toEqual([
      ["Вес", [63, 61]],
      ["Присед: вес", [45]],
      ["Жим: вес", [20]],
    ]);
    const noName = { ...exercises, columns: exercises.columns?.slice(1) ?? null };
    expect(progressSeries(template([noName]), entries)).toEqual([]);
  });

  it("подписывает изменение со знаком и единицей", () => {
    const points = (...values: number[]) =>
      values.map((value, index) => ({ date: `2026-01-0${index + 1}`, value }));
    expect(changeLabel(weight, points(63, 61.5))).toBe("−1,5 кг");
    expect(changeLabel({ unit: null }, points(1, 3))).toBe("+2");
    expect(changeLabel(weight, points(60, 60))).toBe("±0 кг");
    expect(changeLabel(weight, points(60))).toBe("");
  });

  it("собирает цитату из текста и текстовых полей", () => {
    const quote = template([note, { ...note, id: "src", label: "Источник" }], "quote");
    expect(quoteOf(quote, entry("2026-01-01", { n: "Автор", src: "" }, " Текст "))).toEqual({
      text: "Текст",
      signature: "Автор",
    });
    expect(quoteOf(quote, entry("2026-01-01", {}, "  "))).toBeNull();
    expect(quoteOf(template([note]), entry("2026-01-01", {}, "Текст"))).toBeNull();
  });
});

describe("заголовок по типу записи", () => {
  const song: TemplateField = {
    id: "m",
    label: "Подо что танцую",
    kind: "text",
    unit: null,
    columns: null,
  };

  it("собирает заголовок из даты и полей по подписям", () => {
    const body = { ...template([weight, song]), titlePattern: "Замер от {дата}: {вес} кг {Нет}" };
    expect(titleFromPattern(body, "2026-12-15", { w: 61.5 })).toBe(
      "Замер от 15 декабря 2026: 61,5 кг",
    );
    const dance = { ...template([song, exercises]), titlePattern: "{подо что танцую}{Упражнения}" };
    expect(titleFromPattern(dance, "2026-12-15", { m: "Paparazzi", ex: [] })).toBe("Paparazzi");
    expect(titleFromPattern(dance, "2026-12-15", {})).toBeNull();
    expect(titleFromPattern(template([song]), "2026-12-15", { m: "Paparazzi" })).toBeNull();
    expect(titleFieldIds(dance)).toEqual(new Set(["m", "ex"]));
    expect(titleFieldIds(template([song]))).toEqual(new Set());
  });

  it("находит неизвестные поля и выбирает, как вводится заголовок", () => {
    expect(unknownTitleFields("{Дата} {Вес} {Упражнения} {Пульс}", [weight, exercises])).toEqual([
      "Упражнения",
      "Пульс",
    ]);
    expect(titleMode(undefined)).toBe("manual");
    expect(titleMode(template([weight]))).toBe("manual");
    expect(titleMode(template([note], "quote"))).toBe("none");
    expect(titleMode({ ...template([weight]), titlePattern: "{дата}" })).toBe("pattern");
  });
});
