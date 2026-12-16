import { afterEach, describe, expect, it, vi } from "vitest";

import { fakePicture, installCanvasStub } from "@/test/media";

import {
  combine,
  findPreset,
  hueToRgb,
  isNeutral,
  NEUTRAL,
  ORIGINAL_PRESET_ID,
  PRESETS,
  type Preset,
} from "./adjustments";
import { editedName, extensionOf } from "./exportFormats";
import {
  applyGeometry,
  aspectRatio,
  centeredCrop,
  denormalize,
  isNeutralGeometry,
  moveCrop,
  NEUTRAL_GEOMETRY,
  orientedSize,
  resizeCrop,
  rotate,
  straightenScale,
} from "./geometry";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const warm: Preset = {
  id: "warm",
  name: "Тёплый",
  code: "W",
  values: { warmth: 40, shadowHue: 20 },
};

describe("настройки и фильтры", () => {
  it("складывает фильтр с силой и ручные настройки", () => {
    const result = combine({ ...NEUTRAL, warmth: 10 }, warm, 0.5);
    expect(result.warmth).toBe(30);
    expect(result.shadowHue).toBe(20);
  });

  it("не выходит за диапазон ползунка", () => {
    expect(combine({ ...NEUTRAL, warmth: 90 }, warm, 1).warmth).toBe(100);
  });

  it("оставляет чёрно-белый фильтр чёрно-белым при ручной насыщенности", () => {
    const noir = findPreset("noir");
    expect(combine({ ...NEUTRAL, saturation: 50 }, noir, 1).saturation).toBe(-100);
  });

  it("берёт ручной оттенок, если тонирование усилили вручную", () => {
    const sepia = findPreset("sepia");
    const user = {
      ...NEUTRAL,
      shadowTone: 20,
      shadowHue: 200,
      highlightTone: 10,
      highlightHue: 300,
    };
    const result = combine(user, sepia, 1);
    expect(result.shadowHue).toBe(200);
    expect(result.highlightHue).toBe(300);
    expect(combine(NEUTRAL, sepia, 1).highlightHue).toBe(38);
    expect(combine(NEUTRAL, findPreset(ORIGINAL_PRESET_ID), 1)).toEqual(NEUTRAL);
  });

  it("узнаёт нейтральные настройки без учёта оттенков", () => {
    expect(isNeutral({ ...NEUTRAL, shadowHue: 10 })).toBe(true);
    expect(isNeutral({ ...NEUTRAL, fade: 1 })).toBe(false);
  });

  it("возвращает оригинал для неизвестного фильтра", () => {
    expect(findPreset("nope").id).toBe(ORIGINAL_PRESET_ID);
    expect(PRESETS.length).toBeGreaterThan(10);
  });

  it("переводит оттенок в цвет", () => {
    expect(hueToRgb(0)).toEqual([1, 0, 0]);
    expect(hueToRgb(120)).toEqual([0, 1, 0]);
    expect(hueToRgb(240)).toEqual([0, 0, 1]);
  });
});

describe("форматы сохранения", () => {
  it("знает расширения", () => {
    expect(extensionOf("image/png")).toBe("png");
    expect(extensionOf("image/webp")).toBe("webp");
    expect(extensionOf("image/bmp" as "image/png")).toBe("jpg");
  });

  it("строит имя правки", () => {
    expect(editedName("Отпуск.jpeg", "image/jpeg", "Фото")).toBe("Отпуск — обработано.jpg");
    expect(editedName(null, "image/png", "Фото")).toBe("Фото.png");
    expect(editedName(" .png", "image/png", "Фото")).toBe("Фото.png");
  });
});

describe("кадрирование", () => {
  it("поворачивает в обе стороны", () => {
    expect(rotate(0, 1)).toBe(90);
    expect(rotate(270, 1)).toBe(0);
    expect(rotate(0, -1)).toBe(270);
    expect(rotate(90, -1)).toBe(0);
  });

  it("берёт размер холста и меняет стороны при повороте", () => {
    const picture = fakePicture(400, 300);
    expect(orientedSize(picture, 0)).toEqual({ width: 400, height: 300 });
    expect(orientedSize(picture, 90)).toEqual({ width: 300, height: 400 });
  });

  it("считает увеличение при выравнивании", () => {
    expect(straightenScale({ width: 100, height: 100 }, 0)).toBe(1);
    expect(straightenScale({ width: 200, height: 100 }, 10)).toBeGreaterThan(1);
    expect(straightenScale({ width: 100, height: 200 }, -10)).toBeGreaterThan(1);
  });

  it("знает соотношение сторон", () => {
    const frame = { width: 400, height: 200 };
    expect(aspectRatio("original", frame)).toBe(2);
    expect(aspectRatio("free", frame)).toBeNull();
    expect(aspectRatio("1:1", frame)).toBe(1);
  });

  it("ставит рамку по центру", () => {
    expect(centeredCrop(null, { width: 4, height: 3 })).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    });
    const square = centeredCrop(1, { width: 400, height: 200 });
    expect(square).toEqual({ x: 0.25, y: 0, width: 0.5, height: 1 });
    const wide = centeredCrop(4, { width: 400, height: 200 });
    expect(wide).toEqual({ x: 0, y: 0.25, width: 1, height: 0.5 });
  });

  it("двигает рамку в пределах кадра", () => {
    const crop = { x: 0.2, y: 0.2, width: 0.5, height: 0.5 };
    expect(moveCrop(crop, 1, -1)).toEqual({ x: 0.5, y: 0, width: 0.5, height: 0.5 });
  });

  it("тянет рамку за каждый угол", () => {
    const crop = { x: 0.2, y: 0.2, width: 0.4, height: 0.4 };
    const frame = { width: 100, height: 100 };
    expect(resizeCrop(crop, "se", { x: 0.9, y: 0.7 }, null, frame)).toEqual({
      x: 0.2,
      y: 0.2,
      width: expect.closeTo(0.7) as number,
      height: expect.closeTo(0.5) as number,
    });
    const nw = resizeCrop(crop, "nw", { x: 0, y: 0.1 }, null, frame);
    expect(nw.x).toBeCloseTo(0);
    expect(nw.y).toBeCloseTo(0.1);
    const ne = resizeCrop(crop, "ne", { x: 1.5, y: -1 }, 1, frame);
    expect(ne.width).toBeCloseTo(ne.height);
    const sw = resizeCrop(crop, "sw", { x: 0.19, y: 0.21 }, 2, frame);
    expect(sw.width).toBeCloseTo(sw.height * 2);
    expect(sw.width).toBeGreaterThanOrEqual(0.05);
  });

  it("переводит доли в пиксели", () => {
    expect(
      denormalize({ x: 0.5, y: 0.5, width: 0, height: 0.25 }, { width: 400, height: 200 }),
    ).toEqual({
      x: 200,
      y: 100,
      width: 1,
      height: 50,
    });
  });

  it("узнаёт нетронутый кадр", () => {
    expect(isNeutralGeometry(NEUTRAL_GEOMETRY)).toBe(true);
    expect(isNeutralGeometry({ ...NEUTRAL_GEOMETRY, flipV: true })).toBe(false);
  });

  it("рисует поворот, отражение и обрезку на холсте", () => {
    const stub = installCanvasStub();
    const picture = fakePicture(400, 200);
    const geometry = {
      ...NEUTRAL_GEOMETRY,
      rotation: 90 as const,
      flipH: true,
      flipV: true,
      crop: { x: 0, y: 0, width: 0.5, height: 0.5 },
    };
    const cropped = applyGeometry(picture, geometry, { crop: true, maxSide: 50 });
    expect([cropped.width, cropped.height]).toEqual([25, 50]);
    expect(stub.calls2d.map((call) => call.name)).toEqual(
      expect.arrayContaining(["scale", "translate", "rotate", "drawImage"]),
    );
    const full = applyGeometry(picture, geometry, { crop: false, maxSide: 4096 });
    expect([full.width, full.height]).toEqual([200, 400]);
  });
});
