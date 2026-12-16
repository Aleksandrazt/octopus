import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FakeStream, FakeTrack, installCanvasStub, stubVideoPlayback } from "@/test/media";

import { imageSignature, readClipboardImage, useClipboardWatch } from "./clipboardWatch";
import {
  CaptureCancelledError,
  captureScreenshot,
  grabFrame,
  isCaptureSupported,
  playStream,
  requestScreen,
  stopStream,
} from "./screen";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function stubDisplayMedia(implementation: () => Promise<unknown>) {
  const getDisplayMedia = vi.fn(implementation);
  vi.stubGlobal("navigator", { ...navigator, mediaDevices: { getDisplayMedia } });
  return getDisplayMedia;
}

const screenStream = () =>
  new FakeStream([new FakeTrack("video", { width: 1280, height: 720 })]) as unknown as MediaStream;

describe("захват экрана", () => {
  it("знает, умеет ли браузер снимать экран", () => {
    expect(isCaptureSupported()).toBe(false);
    stubDisplayMedia(async () => screenStream());
    expect(isCaptureSupported()).toBe(true);
  });

  it("без поддержки сообщает понятную ошибку", async () => {
    await expect(requestScreen({ surface: "monitor" })).rejects.toThrow("Chrome или Edge");
  });

  it("просит окно со звуком системы и оставляет фокус на вкладке", async () => {
    const setFocusBehavior = vi.fn();
    vi.stubGlobal(
      "CaptureController",
      class {
        setFocusBehavior = setFocusBehavior;
      },
    );
    const getDisplayMedia = stubDisplayMedia(async () => screenStream());
    await requestScreen({ surface: "window", systemAudio: true, frameRate: 60, keepFocus: true });
    expect(getDisplayMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        video: { displaySurface: "window", frameRate: 60 },
        audio: expect.objectContaining({ echoCancellation: false }),
        systemAudio: "include",
        selfBrowserSurface: "exclude",
      }),
    );
    expect(setFocusBehavior).toHaveBeenCalledWith("focus-capturing-application");
  });

  it("не падает, если браузер отказался менять фокус", async () => {
    vi.stubGlobal(
      "CaptureController",
      class {
        setFocusBehavior() {
          throw new Error("monitor");
        }
      },
    );
    const getDisplayMedia = stubDisplayMedia(async () => screenStream());
    await expect(requestScreen({ surface: "monitor", keepFocus: true })).resolves.toBeDefined();
    expect(getDisplayMedia).toHaveBeenCalledWith(
      expect.objectContaining({ audio: false, systemAudio: "exclude" }),
    );
  });

  it("отмену выбора превращает в отдельную ошибку", async () => {
    stubDisplayMedia(async () => {
      throw new DOMException("no", "NotAllowedError");
    });
    await expect(requestScreen({ surface: "monitor" })).rejects.toBeInstanceOf(
      CaptureCancelledError,
    );
    stubDisplayMedia(async () => {
      throw new Error("device");
    });
    await expect(requestScreen({ surface: "monitor" })).rejects.toThrow("доступ к экрану");
  });

  it("останавливает все дорожки потока", () => {
    const track = new FakeTrack("video");
    stopStream(new FakeStream([track]) as unknown as MediaStream);
    stopStream(null);
    expect(track.readyState).toBe("ended");
  });

  it("снимает кадр в размере видео", async () => {
    installCanvasStub();
    stubVideoPlayback({ width: 640, height: 360 });
    const frame = await grabFrame(screenStream());
    expect([frame.width, frame.height]).toEqual([640, 360]);
  });

  it("ждёт размер кадра, если видео ещё не знает его", async () => {
    stubVideoPlayback({ width: 0, height: 0 });
    const create = document.createElement.bind(document);
    let video: HTMLElement | undefined;
    vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      const element = create(tag);
      video ??= element;
      return element;
    });
    let ready = false;
    const playing = playStream(screenStream()).then((element) => {
      ready = true;
      return element;
    });
    await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalled());
    await Promise.resolve();
    expect(ready).toBe(false);
    video?.dispatchEvent(new Event("resize"));
    await expect(playing).resolves.toBe(video);
  });

  it("делает снимок после паузы и сообщает отсчёт", async () => {
    vi.useFakeTimers();
    installCanvasStub();
    stubVideoPlayback();
    const track = new FakeTrack("video");
    stubDisplayMedia(async () => new FakeStream([track]));
    const ticks: number[] = [];
    const shot = captureScreenshot("monitor", 2, (left) => ticks.push(left));
    await vi.advanceTimersByTimeAsync(2000);
    const frame = await shot;
    expect(ticks).toEqual([2, 1]);
    expect(frame.width).toBe(1280);
    expect(track.readyState).toBe("ended");
  });
});

describe("буфер обмена", () => {
  function stubClipboard(items: ReadonlyArray<{ types: string[]; blob: Blob }> | Error) {
    const read = vi.fn(async () => {
      if (items instanceof Error) {
        throw items;
      }
      return items.map((item) => ({ types: item.types, getType: async () => item.blob }));
    });
    vi.stubGlobal("navigator", { ...navigator, clipboard: { read } });
    return read;
  }

  it("достаёт картинку из буфера", async () => {
    const image = new Blob(["png"], { type: "image/png" });
    stubClipboard([
      { types: ["text/plain"], blob: new Blob() },
      { types: ["image/png"], blob: image },
    ]);
    await expect(readClipboardImage()).resolves.toBe(image);
  });

  it("без картинки, доступа или поддержки возвращает пусто", async () => {
    stubClipboard([{ types: ["text/plain"], blob: new Blob() }]);
    await expect(readClipboardImage()).resolves.toBeUndefined();
    stubClipboard(new Error("denied"));
    await expect(readClipboardImage()).resolves.toBeUndefined();
    vi.stubGlobal("navigator", { ...navigator, clipboard: undefined });
    await expect(readClipboardImage()).resolves.toBeUndefined();
  });

  it("отпечаток зависит от содержимого", async () => {
    const first = await imageSignature(new Blob(["a"]));
    expect(first).toMatch(/^[0-9a-f]{40}$/);
    expect(await imageSignature(new Blob(["b"]))).not.toBe(first);
    vi.stubGlobal("crypto", {});
    expect(await imageSignature(new Blob(["abc"], { type: "image/png" }))).toBe("image/png:3");
  });

  it("при возвращении во вкладку открывает только новый снимок", async () => {
    let current = new Blob(["old"], { type: "image/png" });
    const read = vi.fn(async () => [{ types: ["image/png"], getType: async () => current }]);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { read } });
    const onImage = vi.fn();
    const { result, unmount } = renderHook(() => useClipboardWatch(true, onImage));
    await waitFor(() => expect(read).toHaveBeenCalledOnce());

    await act(async () => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(onImage).not.toHaveBeenCalled();

    current = new Blob(["new"], { type: "image/png" });
    await act(async () => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(onImage).toHaveBeenCalledWith(current));

    // Вставленный вручную снимок помечается открытым
    const pasted = new Blob(["pasted"], { type: "image/png" });
    await act(() => result.current(pasted));
    current = pasted;
    await act(async () => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(4));
    expect(onImage).toHaveBeenCalledOnce();
    unmount();
  });

  it("выключенное наблюдение буфер не читает", () => {
    const read = vi.fn();
    vi.stubGlobal("navigator", { ...navigator, clipboard: { read } });
    renderHook(() => useClipboardWatch(false, vi.fn()));
    window.dispatchEvent(new Event("focus"));
    expect(read).not.toHaveBeenCalled();
  });
});
