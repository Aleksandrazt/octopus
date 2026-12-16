import { afterEach, describe, expect, it, vi } from "vitest";

import { fakePicture, fakeWebGl, installCanvasStub, type Call } from "@/test/media";

import { NEUTRAL } from "./adjustments";
import { NEUTRAL_GEOMETRY } from "./geometry";
import { exportPhoto, PhotoRenderer } from "./renderer";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Холст, который отдаёт заданный WebGL-контекст */
function canvasWith(gl: unknown): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  vi.spyOn(canvas, "getContext").mockReturnValue(gl as RenderingContext);
  return canvas;
}

/** WebGL с переопределёнными методами */
function glWith(overrides: Record<string, unknown>, calls: Call[] = []) {
  const base = fakeWebGl(calls);
  return new Proxy(overrides, {
    get: (target, key) => (key in target ? target[key as string] : Reflect.get(base, key)),
  });
}

describe("рендер фото на видеокарте", () => {
  it("сообщает, что WebGL недоступен", () => {
    expect(() => new PhotoRenderer(canvasWith(null))).toThrow(/WebGL/);
  });

  it("сообщает об ошибке сборки шейдера и программы", () => {
    expect(
      () => new PhotoRenderer(canvasWith(glWith({ getShaderParameter: () => false }))),
    ).toThrow(/не собрались/);
    expect(
      () => new PhotoRenderer(canvasWith(glWith({ getProgramParameter: () => false }))),
    ).toThrow(/не собрались/);
    expect(() => new PhotoRenderer(canvasWith(glWith({ createShader: () => null })))).toThrow(
      /Видеокарта/,
    );
  });

  it("загружает картинку, рисует и освобождает видеокарту", () => {
    const calls: Call[] = [];
    const renderer = new PhotoRenderer(canvasWith(fakeWebGl(calls)));
    expect(renderer.maxSize).toBe(8192);
    renderer.setImage(fakePicture(320, 240));
    expect([renderer.canvas.width, renderer.canvas.height]).toEqual([320, 240]);
    renderer.render({ ...NEUTRAL, exposure: 50 });
    renderer.render(NEUTRAL);
    const names = calls.map((call) => call.name);
    expect(names).toEqual(
      expect.arrayContaining(["texImage2D", "uniform1f", "uniform3fv", "drawArrays"]),
    );
    renderer.dispose({ releaseContext: false });
    expect(names).not.toContain("loseContext");
    renderer.dispose();
    expect(calls.map((call) => call.name)).toContain("loseContext");
  });

  it("берёт запасной предел текстуры", () => {
    const renderer = new PhotoRenderer(canvasWith(glWith({ getParameter: () => null })));
    expect(renderer.maxSize).toBe(4096);
  });

  it("собирает фото в полном размере в файл", async () => {
    const stub = installCanvasStub();
    const blob = await exportPhoto(fakePicture(), NEUTRAL_GEOMETRY, NEUTRAL, "image/jpeg", 0.9);
    expect(blob.type).toBe("image/jpeg");
    expect(stub.callsGl.map((call) => call.name)).toContain("loseContext");
  });
});
