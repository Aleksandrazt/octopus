import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakeStream, FakeTrack, installMediaStubs } from "@/test/media";

import { trimRecording } from "./trim";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

interface Driven {
  video: HTMLVideoElement & { currentTime: number };
}

/** Перехватить созданный обрезкой видео-элемент и управлять им */
function captureVideo(
  options: { capture?: boolean; onPlay?: (video: HTMLVideoElement) => void } = {},
) {
  const driven: Partial<Driven> = {};
  const original = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
    const element = original(tag);
    if (tag === "video") {
      let time = 0;
      Object.defineProperty(element, "currentTime", {
        get: () => time,
        set: (value: number) => {
          time = value;
        },
      });
      if (options.capture !== false) {
        Object.assign(element, { captureStream: () => new FakeStream([new FakeTrack("video")]) });
      }
      vi.spyOn(element as HTMLVideoElement, "play").mockImplementation(async () => {
        options.onPlay?.(element as HTMLVideoElement);
      });
      vi.spyOn(element as HTMLVideoElement, "pause").mockImplementation(() => undefined);
      driven.video = element as Driven["video"];
    }
    return element;
  }) as typeof document.createElement);
  return driven;
}

async function loadAndSeek(driven: Partial<Driven>) {
  await vi.waitFor(() => expect(driven.video).toBeDefined());
  driven.video?.dispatchEvent(new Event("loadedmetadata"));
  await Promise.resolve();
  await Promise.resolve();
  driven.video?.dispatchEvent(new Event("seeked"));
}

beforeEach(() => {
  installMediaStubs();
  vi.stubGlobal("URL", { createObjectURL: () => "blob:test", revokeObjectURL: vi.fn() });
});

describe("обрезка записи", () => {
  it("перезаписывает выбранный отрезок", async () => {
    const progress: number[] = [];
    const driven = captureVideo({
      onPlay: (video) => {
        video.currentTime = 2;
        video.dispatchEvent(new Event("timeupdate"));
        video.currentTime = 5;
        video.dispatchEvent(new Event("timeupdate"));
        video.dispatchEvent(new Event("timeupdate"));
      },
    });
    const result = trimRecording(new Blob(["v"]), 1, 4, "video/webm", (value) =>
      progress.push(value),
    );
    await loadAndSeek(driven);
    const blob = await result;
    expect(blob.type).toBe("video/webm");
    expect(progress[0]).toBeCloseTo(1 / 3);
    expect(progress.at(-1)).toBe(1);
  });

  it("останавливается по концу видео", async () => {
    const driven = captureVideo({ onPlay: (video) => video.dispatchEvent(new Event("ended")) });
    const result = trimRecording(new Blob(["v"]), 0, 4, "video/mp4", () => undefined);
    await loadAndSeek(driven);
    await expect(result).resolves.toBeInstanceOf(Blob);
  });

  it("сообщает об отмене", async () => {
    const abort = new AbortController();
    const driven = captureVideo({ onPlay: () => abort.abort() });
    const result = trimRecording(new Blob(["v"]), 0, 4, "video/mp4", () => undefined, abort.signal);
    await loadAndSeek(driven);
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
  });

  it("сообщает, что браузер не умеет обрезать", async () => {
    const driven = captureVideo({ capture: false });
    const result = trimRecording(new Blob(["v"]), 0, 4, "video/mp4", () => undefined);
    await loadAndSeek(driven);
    await expect(result).rejects.toThrow(/не умеет обрезать/);
  });

  it("сообщает, что запись не читается", async () => {
    const driven = captureVideo();
    const result = trimRecording(new Blob(["v"]), 0, 4, "video/mp4", () => undefined);
    await vi.waitFor(() => expect(driven.video).toBeDefined());
    driven.video?.dispatchEvent(new Event("error"));
    await expect(result).rejects.toThrow(/прочитать запись/);
  });
});
