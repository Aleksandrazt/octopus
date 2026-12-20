import { describe, expect, it } from "vitest";

import {
  BASE_WIDTH,
  CENTERED,
  cellRect,
  collageSize,
  coverRect,
  findLayout,
  LAYOUTS,
  panFraming,
} from "./layouts";
import { fillEmpty, forgetPhoto, INITIAL_SCENE, slotsOf, swapSlots, withSlot } from "./scene";

const SQUARE = { width: 1000, height: 1000 };

describe("сетки коллажа", () => {
  it.each(LAYOUTS.map((layout) => [layout.title, layout] as const))(
    "%s покрывает холст целиком без наложений",
    (_, layout) => {
      const area = layout.cells.reduce((sum, cell) => sum + cell.width * cell.height, 0);
      expect(area).toBeCloseTo(1);
      for (const cell of layout.cells) {
        expect(cell.x + cell.width).toBeLessThanOrEqual(1 + 1e-9);
        expect(cell.y + cell.height).toBeLessThanOrEqual(1 + 1e-9);
      }
    },
  );

  it("оставляет одинаковый отступ по краям и между фото", () => {
    const [left, right] = findLayout("two-columns").cells.map((cell) => cellRect(cell, SQUARE, 20));
    expect(left).toEqual({ x: 20, y: 20, width: 470, height: 960 });
    expect(right).toEqual({ x: 510, y: 20, width: 470, height: 960 });
    expect((right?.x ?? 0) - ((left?.x ?? 0) + (left?.width ?? 0))).toBe(20);
  });

  it("считает размер по формату при постоянной ширине", () => {
    expect(collageSize("1:1")).toEqual({ width: BASE_WIDTH, height: 1080 });
    expect(collageSize("4:5")).toEqual({ width: BASE_WIDTH, height: 1350 });
    expect(collageSize("9:16")).toEqual({ width: BASE_WIDTH, height: 1920 });
  });

  it("закрывает ячейку фото без искажений и двигает его в пределах кадра", () => {
    const cell = { x: 0, y: 0, width: 100, height: 100 };
    const photo = { width: 400, height: 200 };
    expect(coverRect(photo, cell, CENTERED)).toEqual({ x: -50, y: 0, width: 200, height: 100 });

    const moved = panFraming(photo, cell, CENTERED, { width: 25, height: 40 });
    expect(moved.offsetX).toBeCloseTo(-0.5);
    // По высоте запаса нет: фото не сдвигается
    expect(moved.offsetY).toBe(0);
    const far = panFraming(photo, cell, CENTERED, { width: 500, height: 0 });
    expect(far.offsetX).toBe(-1);
    expect(coverRect(photo, cell, far).x).toBe(0);
  });
});

describe("сцена коллажа", () => {
  it("раскладывает новые фото по пустым ячейкам и меняет их местами", () => {
    const scene = fillEmpty({ ...INITIAL_SCENE, layoutId: "two-columns" }, [1, 2, 3]);
    expect(slotsOf(scene).map((slot) => slot.photo)).toEqual([1, 2]);

    const swapped = swapSlots(scene, 0, 1);
    expect(slotsOf(swapped).map((slot) => slot.photo)).toEqual([2, 1]);

    const refilled = fillEmpty(forgetPhoto(swapped, 2), [3]);
    expect(slotsOf(refilled).map((slot) => slot.photo)).toEqual([3, 1]);
  });

  it("помнит фото лишних ячеек при смене сетки на меньшую и обратно", () => {
    const grid = fillEmpty({ ...INITIAL_SCENE, layoutId: "grid-2x2" }, [1, 2, 3, 4]);
    const pair = { ...grid, layoutId: "two-rows" };
    expect(slotsOf(pair).map((slot) => slot.photo)).toEqual([1, 2]);
    expect(slotsOf({ ...pair, layoutId: "grid-2x2" }).map((slot) => slot.photo)).toEqual([
      1, 2, 3, 4,
    ]);
  });

  it("ставит фото в дальнюю ячейку, дополняя пустыми", () => {
    const scene = withSlot(INITIAL_SCENE, 2, { photo: 7, framing: CENTERED });
    expect(slotsOf(scene).map((slot) => slot.photo)).toEqual([null, null, 7, null]);
  });
});
