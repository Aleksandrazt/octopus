import { describe, expect, it } from "vitest";

import {
  changeLabel,
  formatValue,
  inputsFromValues,
  knownNames,
  namesInGroup,
  parseNumber,
  presetInputs,
  progressSeries,
  quoteOf,
  rowGroups,
  sameInputs,
  savedRowGroups,
  splitServiceEntries,
  titleFieldIds,
  titleFromPattern,
  titleMode,
  unknownTitleFields,
  valuesFromInputs,
} from "./templates";
import { column, entry, field, template } from "./testFixtures";

const weight = field({ id: "w", label: "Вес", kind: "number", unit: "кг" });
const note = field({ id: "n", label: "Заметка", kind: "text" });
const exercises = field({
  id: "ex",
  label: "Упражнения",
  kind: "list",
  columns: [
    column({ id: "name", label: "Упражнение", kind: "text" }),
    column({ id: "reps", label: "Повторы", kind: "number" }),
    column({ id: "kg", label: "Вес", kind: "number", unit: "кг" }),
  ],
});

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
    expect(parsed.errors).toEqual({ "ex/0/reps": "Нужно число" });
    expect(valuesFromInputs([weight, exercises], { w: "abc", ex: "" })).toEqual({
      values: {},
      invalid: ["Вес"],
      errors: { w: "Нужно число" },
    });
    expect(valuesFromInputs([weight], { w: [] })).toEqual({ values: {}, invalid: [], errors: {} });
  });

  it("принимает числа от 0, вес в килограммах — не больше 1000", () => {
    expect(valuesFromInputs([weight], { w: "1000" }).values).toEqual({ w: 1000 });
    expect(valuesFromInputs([weight], { w: "0" }).values).toEqual({ w: 0 });
    expect(valuesFromInputs([weight], { w: "99 999 999" })).toEqual({
      values: {},
      invalid: ["Вес"],
      errors: { w: "Число от 0 до 1\u00a0000" },
    });
    const rows = valuesFromInputs([exercises], { ex: [{ name: "Присед", reps: "-3" }] });
    expect(rows.errors).toEqual({ "ex/0/reps": "Число от 0 до 1\u00a0000\u00a0000" });
    expect(rows.values).toEqual({ ex: [{ name: "Присед" }] });
  });

  it("принимает только варианты выбора", () => {
    const sore = field({ id: "s", label: "Ноги", kind: "choice", options: ["нет", "сильная"] });
    expect(valuesFromInputs([sore], { s: " сильная " })).toEqual({
      values: { s: "сильная" },
      invalid: [],
      errors: {},
    });
    expect(valuesFromInputs([sore], { s: "средняя" })).toEqual({
      values: {},
      invalid: ["Ноги"],
      errors: { s: "Выбери вариант из списка" },
    });
  });

  it("сравнивает формы без учёта пробелов и пустых значений", () => {
    expect(sameInputs({ w: " 61 ", ex: [] }, { w: "61" })).toBe(true);
    expect(sameInputs({ ex: [{ name: "Присед" }] }, { ex: [{ name: "Присед " }] })).toBe(true);
    expect(sameInputs({ w: "61" }, { w: "62" })).toBe(false);
  });
});

describe("динамика и цитаты", () => {
  it("строит графики числовых полей; списки сравниваются отдельно", () => {
    const entries = [
      entry("2026-01-01", { w: 63, ex: [{ name: "Присед", kg: 40 }] }),
      entry("2026-01-08", { w: "нет" as never }),
      entry("2026-01-15", { w: 61 }),
    ];
    const series = progressSeries(template([weight, note, exercises]), entries);
    expect(series.map(({ label, points }) => [label, points.map(({ value }) => value)])).toEqual([
      ["Вес", [63, 61]],
    ]);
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

describe("план и группы списка", () => {
  const groups = column({
    id: "g",
    label: "Группа",
    kind: "choice",
    options: ["Ноги", "Пресс"],
  });
  const workout = field({
    ...exercises,
    columns: [...(exercises.columns ?? []), groups],
    groupBy: "g",
    preset: [
      { name: "Присед", g: "Ноги", reps: 8 },
      { name: "Мёртвый жук", g: "Пресс", reps: 10, kg: 3 },
    ],
  });

  it("подставляет план и переносит пустые ячейки из прошлой записи", () => {
    const previous = entry("2026-01-01", {
      ex: [
        { name: "присед ", reps: 6, kg: 50 },
        { name: "Мёртвый жук", kg: 2 },
      ],
    });
    expect(presetInputs(template([weight, workout]), previous)).toEqual({
      ex: [
        // Повторы из плана, вес — с прошлой тренировки; название — как в плане
        { name: "Присед", g: "Ноги", reps: "8", kg: "50" },
        { name: "Мёртвый жук", g: "Пресс", reps: "10", kg: "3" },
      ],
    });
    expect(presetInputs(template([workout]))).toEqual({
      ex: [
        { name: "Присед", g: "Ноги", reps: "8" },
        { name: "Мёртвый жук", g: "Пресс", reps: "10", kg: "3" },
      ],
    });
    expect(presetInputs(template([exercises]), previous)).toEqual({});
  });

  it("делит строки на группы в порядке вариантов, без группы — в конце", () => {
    const rows = [{ g: "Пресс" }, { g: "" }, { g: "Ноги" }, { g: "Плечи" }];
    expect(rowGroups(workout, rows)).toEqual([
      { name: "Ноги", indices: [2] },
      { name: "Пресс", indices: [0] },
      { name: "", indices: [1, 3] },
    ]);
    expect(rowGroups(exercises, rows)).toEqual([{ name: "", indices: [0, 1, 2, 3] }]);
  });

  it("для чтения сохраняет группу, убранную из шаблона, и опускает пустые", () => {
    const rows: Record<string, string>[] = [{ g: "" }, { g: "Плечи" }, { g: "Пресс" }, {}];
    expect(savedRowGroups(workout, rows)).toEqual([
      { name: "Пресс", indices: [2] },
      { name: "Плечи", indices: [1] },
      { name: "", indices: [0, 3] },
    ]);
  });

  it("подсказывает названия своей группы, а в конце — без действующей группы", () => {
    const names = knownNames(workout, [
      entry("2026-01-01", {
        ex: [
          { name: "Выпады", g: "Ноги" },
          { name: "мёртвый жук ", g: "Ноги" },
        ],
      }),
      entry("2026-01-02", {
        ex: [{ name: "Берпи" }, { name: "Жим стоя", g: "Плечи" }],
      }),
    ]);
    // «Мёртвый жук» записан в обеих группах, группы «Плечи» в шаблоне нет
    expect(namesInGroup(names, "Ноги")).toEqual([
      "Присед",
      "Мёртвый жук",
      "Выпады",
      "Берпи",
      "Жим стоя",
    ]);
    expect(namesInGroup(names, "Пресс")).toEqual(["Мёртвый жук", "Берпи", "Жим стоя"]);
    // Строкам без группы подходят все названия в исходном порядке
    expect(namesInGroup(names, "")).toEqual([
      "Присед",
      "Мёртвый жук",
      "Берпи",
      "Жим стоя",
      "Выпады",
    ]);
  });

  it("подсказывает все названия в списке без групп", () => {
    const names = knownNames(exercises, [entry("2026-01-01", { ex: [{ name: "Присед" }] })]);
    expect(namesInGroup(names, "")).toEqual(["Присед"]);
  });

  it("не сохраняет строку, где выбрана только группа", () => {
    expect(valuesFromInputs([workout], { ex: [{ g: "Ноги" }, { g: "Пресс", reps: "" }] })).toEqual({
      values: {},
      invalid: [],
      errors: {},
    });
    expect(valuesFromInputs([workout], { ex: [{ g: "Ноги", name: "Присед" }] })).toEqual({
      values: { ex: [{ g: "Ноги", name: "Присед" }] },
      invalid: [],
      errors: {},
    });
  });
});

describe("заголовок по типу записи", () => {
  const song = field({ id: "m", label: "Подо что танцую", kind: "text" });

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

describe("служебные записи", () => {
  it("уходят в конец дня, порядок внутри групп прежний", () => {
    const own = template([]);
    const award = { ...template([]), id: "award", countsAsActivity: false };
    const day = [
      { id: "a1", templateId: "award" },
      { id: "mine", templateId: null },
      { id: "a2", templateId: "award" },
      { id: "typed", templateId: own.id },
    ];
    const split = splitServiceEntries(day, [own, award]);
    expect(split.own.map(({ id }) => id)).toEqual(["mine", "typed"]);
    expect(split.service.map(({ id }) => id)).toEqual(["a1", "a2"]);
  });
});
