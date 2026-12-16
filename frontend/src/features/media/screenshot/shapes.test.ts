import { describe, expect, it } from "vitest";

import {
  constrainEnd,
  isMeaningful,
  isSpanKind,
  moveShape,
  newShapeId,
  nextStepNumber,
  replaceShape,
  shapeAt,
  shapeBounds,
  stepRadius,
  textSize,
  type Shape,
} from "./shapes";
import { COLORS, SIZES, strokeWidth, TOOL_BY_KEY, TOOLS } from "./tools";
import { displayRatio, pointerToImage, useCanvasPoint } from "./useCanvasPointer";

const style = { color: "#fff", width: 2 };
const arrow: Shape = {
  id: "a",
  kind: "arrow",
  from: { x: 0, y: 0 },
  to: { x: 100, y: 0 },
  ...style,
};
const rect: Shape = {
  id: "r",
  kind: "rect",
  from: { x: 50, y: 50 },
  to: { x: 10, y: 10 },
  ...style,
};
const pen: Shape = {
  id: "p",
  kind: "pen",
  points: [
    { x: 0, y: 100 },
    { x: 50, y: 150 },
  ],
  ...style,
};
const text: Shape = { id: "t", kind: "text", at: { x: 200, y: 200 }, text: "Ab\nlonger", ...style };
const step: Shape = { id: "s", kind: "step", at: { x: 300, y: 300 }, number: 4, ...style };

describe("пометки скриншота", () => {
  it("узнаёт пометки, которые рисуются протягиванием", () => {
    expect(isSpanKind("blur")).toBe(true);
    expect(isSpanKind("pen")).toBe(false);
  });

  it("с Shift ведёт линию под 45° и рисует квадрат", () => {
    const end = constrainEnd("line", { x: 0, y: 0 }, { x: 100, y: 10 });
    expect(end.x).toBeCloseTo(Math.hypot(100, 10));
    expect(end.y).toBeCloseTo(0);
    expect(constrainEnd("rect", { x: 0, y: 0 }, { x: -30, y: 10 })).toEqual({ x: -30, y: 30 });
    expect(constrainEnd("ellipse", { x: 0, y: 0 }, { x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
  });

  it("считает границы каждого вида", () => {
    expect(shapeBounds(rect)).toEqual({ x: 10, y: 10, width: 40, height: 40 });
    expect(shapeBounds(pen)).toEqual({ x: 0, y: 100, width: 50, height: 50 });
    expect(shapeBounds(text)).toMatchObject({ x: 200, y: 200 });
    expect(shapeBounds(text).height).toBeCloseTo(2 * textSize(2) * 1.25);
    const radius = stepRadius(2);
    expect(shapeBounds(step)).toEqual({
      x: 300 - radius,
      y: 300 - radius,
      width: radius * 2,
      height: radius * 2,
    });
  });

  it("находит верхнюю пометку под курсором", () => {
    const shapes = [arrow, rect, pen, text, step];
    expect(shapeAt(shapes, { x: 50, y: 3 }, 2)?.id).toBe("a");
    expect(shapeAt(shapes, { x: 75, y: 30 }, 2)).toBeUndefined();
    expect(shapeAt(shapes, { x: 30, y: 10 }, 2)?.id).toBe("r");
    expect(shapeAt(shapes, { x: 25, y: 125 }, 2)?.id).toBe("p");
    expect(shapeAt(shapes, { x: 210, y: 210 }, 2)?.id).toBe("t");
    expect(shapeAt(shapes, { x: 300, y: 300 }, 2)?.id).toBe("s");
    const dot: Shape = {
      id: "d",
      kind: "line",
      from: { x: 5, y: 5 },
      to: { x: 5, y: 5 },
      ...style,
    };
    expect(shapeAt([dot], { x: 6, y: 6 }, 2)?.id).toBe("d");
  });

  it("двигает пометки любого вида", () => {
    expect(moveShape(arrow, 5, 5)).toMatchObject({ from: { x: 5, y: 5 }, to: { x: 105, y: 5 } });
    expect(moveShape(pen, 1, -1)).toMatchObject({
      points: [
        { x: 1, y: 99 },
        { x: 51, y: 149 },
      ],
    });
    expect(moveShape(step, -10, 0)).toMatchObject({ at: { x: 290, y: 300 } });
  });

  it("нумерует шаги и заменяет пометку", () => {
    expect(nextStepNumber([])).toBe(1);
    expect(nextStepNumber([arrow, step])).toBe(5);
    expect(replaceShape([arrow, rect], { ...rect, color: "#000" })[1]?.color).toBe("#000");
  });

  it("отбрасывает случайные щелчки", () => {
    expect(isMeaningful({ ...text, text: "  " } as Shape)).toBe(false);
    expect(isMeaningful(text)).toBe(true);
    expect(isMeaningful({ ...pen, points: [{ x: 0, y: 0 }] } as Shape)).toBe(false);
    expect(isMeaningful({ ...arrow, to: { x: 1, y: 1 } } as Shape)).toBe(false);
    expect(isMeaningful(arrow)).toBe(true);
    expect(isMeaningful(step)).toBe(true);
  });

  it("выдаёт разные идентификаторы", () => {
    expect(newShapeId()).not.toBe(newShapeId());
  });
});

describe("инструменты редактора", () => {
  it("сопоставляет клавиши инструментам", () => {
    expect(TOOL_BY_KEY.get("a")).toBe("arrow");
    expect(TOOLS.every((tool) => TOOL_BY_KEY.get(tool.key) === tool.id)).toBe(true);
    expect(COLORS.length).toBeGreaterThan(4);
    expect(SIZES).toHaveLength(3);
  });

  it("утолщает линии на крупных снимках", () => {
    expect(strokeWidth("s", 800)).toBe(2);
    expect(strokeWidth("l", 3200)).toBe(12);
    expect(strokeWidth("x" as "s", 800)).toBe(3.5);
  });
});

describe("координаты курсора", () => {
  function canvasAt(width: number, rect: Partial<DOMRect>) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = width;
    canvas.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 0, height: 0, ...rect }) as DOMRect;
    return canvas;
  }

  it("переводит экранные точки в пиксели картинки со сдвигом рамки", () => {
    const canvas = canvasAt(200, { left: 10, top: 20, width: 100, height: 100 });
    expect(pointerToImage(canvas, { clientX: 60, clientY: 70 }, { x: 5, y: 5 })).toEqual({
      x: 105,
      y: 105,
    });
    expect(displayRatio(canvas)).toBe(2);
  });

  it("без размера на экране считает масштаб единичным", () => {
    const canvas = canvasAt(200, {});
    expect(pointerToImage(canvas, { clientX: 3, clientY: 4 }, { x: 0, y: 0 })).toEqual({
      x: 3,
      y: 4,
    });
    expect(displayRatio(canvas)).toBe(1);
    expect(displayRatio(null)).toBe(1);
  });

  it("без холста возвращает начало рамки", () => {
    const toImage = useCanvasPoint({ current: null }, { x: 7, y: 8 });
    expect(toImage({ clientX: 100, clientY: 100 })).toEqual({ x: 7, y: 8 });
    const canvas = canvasAt(10, {});
    expect(useCanvasPoint({ current: canvas }, { x: 0, y: 0 })({ clientX: 1, clientY: 2 })).toEqual(
      {
        x: 1,
        y: 2,
      },
    );
  });
});
