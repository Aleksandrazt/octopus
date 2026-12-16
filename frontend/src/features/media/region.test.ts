import { describe, expect, it } from "vitest";

import {
  clamp,
  clampRect,
  containsPoint,
  evenRect,
  fitScale,
  isUsableRect,
  rectFromPoints,
  scaleRect,
} from "./region";

describe("геометрия областей", () => {
  it("строит прямоугольник по углам в любом порядке", () => {
    expect(rectFromPoints({ x: 10, y: 20 }, { x: 4, y: 2 })).toEqual({
      x: 4,
      y: 2,
      width: 6,
      height: 18,
    });
  });

  it("ограничивает значение и прямоугольник границами", () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(clampRect({ x: -10, y: 5, width: 50, height: 100 }, { width: 30, height: 40 })).toEqual({
      x: 0,
      y: 5,
      width: 30,
      height: 35,
    });
  });

  it("масштабирует с округлением до пикселей", () => {
    expect(scaleRect({ x: 1.2, y: 1.6, width: 3, height: 3 }, 2)).toEqual({
      x: 2,
      y: 3,
      width: 6,
      height: 6,
    });
  });

  it("делает координаты и размеры чётными, но не меньше двух", () => {
    expect(evenRect({ x: 3, y: 5, width: 101, height: 1 })).toEqual({
      x: 2,
      y: 4,
      width: 100,
      height: 2,
    });
  });

  it("отличает область от случайного щелчка", () => {
    expect(isUsableRect({ x: 0, y: 0, width: 8, height: 8 })).toBe(true);
    expect(isUsableRect({ x: 0, y: 0, width: 7, height: 50 })).toBe(false);
    expect(isUsableRect({ x: 0, y: 0, width: 2, height: 2 }, 2)).toBe(true);
  });

  it("проверяет попадание точки", () => {
    const rect = { x: 0, y: 0, width: 10, height: 10 };
    expect(containsPoint(rect, { x: 10, y: 5 })).toBe(true);
    expect(containsPoint(rect, { x: 11, y: 5 })).toBe(false);
  });

  it("вписывает картинку в рамку без увеличения", () => {
    expect(fitScale({ width: 200, height: 100 }, { width: 100, height: 100 })).toBe(0.5);
    expect(fitScale({ width: 10, height: 10 }, { width: 100, height: 100 })).toBe(1);
    expect(fitScale({ width: 0, height: 10 }, { width: 100, height: 100 })).toBe(1);
  });
});
