import { afterEach, describe, expect, it, vi } from "vitest";

import { fakeContext2d, fakePicture, installCanvasStub, type Call } from "@/test/media";

import { drawShape, renderDocument } from "./drawShapes";
import type { Shape } from "./shapes";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const style = { color: "#ef4444", width: 3 };
const from = { x: 10, y: 10 };
const to = { x: 110, y: 60 };

const ARROW: Shape = { id: "1", kind: "arrow", from, to, ...style };
const BLUR: Shape = { id: "6", kind: "blur", from, to, ...style };
const TEXT: Shape = { id: "9", kind: "text", at: from, text: "Первая\nВторая", ...style };
const STEP: Shape = { id: "10", kind: "step", at: from, number: 7, ...style };

const SHAPES: ReadonlyArray<Shape> = [
  ARROW,
  { id: "2", kind: "line", from, to, ...style },
  { id: "3", kind: "rect", from, to, ...style },
  { id: "4", kind: "ellipse", from, to, ...style },
  { id: "5", kind: "highlight", from, to, ...style },
  BLUR,
  { id: "7", kind: "pen", points: [from, { x: 20, y: 30 }, to], ...style },
  { id: "8", kind: "marker", points: [from, to], ...style },
  TEXT,
  STEP,
];

function setup() {
  const stub = installCanvasStub();
  const picture = fakePicture(200, 100);
  const calls: Call[] = [];
  const ctx = fakeContext2d(fakePicture(200, 100), calls);
  return { stub, picture, calls, ctx };
}

const names = (calls: ReadonlyArray<Call>) => calls.map((call) => call.name);

describe("отрисовка пометок", () => {
  it.each(SHAPES)("рисует пометку $kind", (shape) => {
    const { picture, calls, ctx } = setup();
    drawShape(shape, { ctx, picture });
    expect(names(calls)[0]).toBe("save");
    expect(names(calls).at(-1)).toBe("restore");
    expect(calls.length).toBeGreaterThan(2);
  });

  it("пишет номер шага и обе строки подписи", () => {
    const { picture, calls, ctx } = setup();
    drawShape(STEP, { ctx, picture });
    drawShape(TEXT, { ctx, picture });
    const texts = calls.filter((call) => call.name === "fillText").map((call) => call.args[0]);
    expect(texts).toEqual(["7", "Первая", "Вторая"]);
  });

  it("пикселизация рисует уменьшенную копию области", () => {
    const { stub, picture, calls, ctx } = setup();
    drawShape(BLUR, { ctx, picture });
    const small = stub.calls2d.find((call) => call.name === "drawImage");
    expect(small?.args.slice(1, 5)).toEqual([10, 10, 100, 50]);
    expect(calls.some((call) => call.name === "drawImage")).toBe(true);
  });

  it("пустую область пикселизации пропускает", () => {
    const { picture, calls, ctx } = setup();
    drawShape({ ...BLUR, to: from } as Shape, { ctx, picture });
    expect(names(calls)).not.toContain("drawImage");
  });

  it("пустой путь от руки не рисует", () => {
    const { picture, calls, ctx } = setup();
    drawShape({ id: "x", kind: "pen", points: [], ...style }, { ctx, picture });
    expect(names(calls)).not.toContain("stroke");
  });

  it("собирает документ со сдвигом рамки обрезки и дополнительными пометками", () => {
    const { picture, calls, ctx } = setup();
    renderDocument(ctx, picture, { shapes: [ARROW], crop: { x: 5, y: 6, width: 50, height: 50 } }, [
      STEP,
    ]);
    expect(calls.find((call) => call.name === "translate")?.args).toEqual([-5, -6]);
    expect(calls.filter((call) => call.name === "fillText")).toHaveLength(1);
    renderDocument(ctx, picture, { shapes: [], crop: null });
    expect(calls.filter((call) => call.name === "translate").at(-1)?.args).toEqual([-0, -0]);
  });
});
