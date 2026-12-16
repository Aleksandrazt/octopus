import { afterEach, describe, expect, it, vi } from "vitest";

import {
  fakeContext2d,
  FakeAudioContext,
  FakeStream,
  FakeTrack,
  installMediaStubs,
  stubVideoPlayback,
} from "@/test/media";

import { cropVideo, listMicrophones, mixAudio, openMicrophone } from "./pipeline";
import {
  chooseMimeType,
  DEFAULT_SETTINGS,
  elapsed,
  extensionFor,
  formatDuration,
  formatSeconds,
  formatSize,
  loadSettings,
  pauseClock,
  resumeClock,
  startClock,
  storeSettings,
  videoBitrate,
} from "./recording";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("параметры записи", () => {
  it("выбирает тип записи и запасной формат", () => {
    expect(chooseMimeType("mp4", () => true)).toEqual({
      mimeType: "video/mp4;codecs=avc1.640028,mp4a.40.2",
      format: "mp4",
    });
    expect(chooseMimeType("mp4", (type) => type === "video/webm")).toEqual({
      mimeType: "video/webm",
      format: "webm",
    });
    expect(chooseMimeType("webm", () => false)).toBeNull();
  });

  it("знает расширение и битрейт", () => {
    expect(extensionFor("video/mp4;codecs=avc1")).toBe("mp4");
    expect(extensionFor("video/webm")).toBe("webm");
    expect(videoBitrate(10, 10, 30)).toBe(2_000_000);
    expect(videoBitrate(7680, 4320, 60)).toBe(40_000_000);
    expect(videoBitrate(1920, 1080, 30)).toBe(6_220_800);
  });

  it("форматирует длительность, секунды и размер", () => {
    expect(formatDuration(65_000)).toBe("1:05");
    expect(formatDuration(3_723_000)).toBe("1:02:03");
    expect(formatDuration(-5)).toBe("0:00");
    expect(formatSeconds(12.44)).toBe("12,4 с");
    expect(formatSize(2.5 * 1024 * 1024)).toBe("2,5 МБ");
    expect(formatSize(100)).toBe("1 КБ");
  });

  it("не считает паузы в таймере", () => {
    const clock = startClock(1000);
    expect(elapsed(clock, 3000)).toBe(2000);
    const paused = pauseClock(clock, 3000);
    expect(pauseClock(paused, 9000)).toBe(paused);
    expect(elapsed(paused, 9000)).toBe(2000);
    const resumed = resumeClock(paused, 10_000);
    expect(resumeClock(resumed, 11_000)).toBe(resumed);
    expect(elapsed(resumed, 11_000)).toBe(3000);
  });

  it("запоминает настройки и переживает испорченное хранилище", () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    storeSettings({ ...DEFAULT_SETTINGS, microphone: true });
    expect(loadSettings().microphone).toBe(true);
    localStorage.setItem(
      "media.recorder.settings",
      JSON.stringify({ format: "avi", frameRate: 24, region: true }),
    );
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, region: true });
    localStorage.setItem("media.recorder.settings", "{bad");
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(() => storeSettings(DEFAULT_SETTINGS)).not.toThrow();
  });
});

describe("звук и видео для записи", () => {
  it("перечисляет микрофоны", async () => {
    installMediaStubs();
    expect(await listMicrophones()).toEqual([
      { id: "", label: "Микрофон 1" },
      { id: "usb-mic", label: "USB-микрофон" },
    ]);
    vi.stubGlobal("navigator", {});
    expect(await listMicrophones()).toEqual([]);
  });

  it("открывает микрофон и сообщает об отказе", async () => {
    const { getUserMedia } = installMediaStubs();
    await openMicrophone("usb-mic");
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({ deviceId: { exact: "usb-mic" } }) as unknown,
    });
    getUserMedia.mockRejectedValueOnce(new Error("denied"));
    await expect(openMicrophone("")).rejects.toThrow(/микрофону/);
  });

  it("сводит звук компьютера и микрофона", () => {
    installMediaStubs();
    const none = mixAudio(undefined, undefined);
    expect(none.track).toBeNull();
    none.setMicrophoneMuted(true);
    none.cleanup();

    const system = mixAudio(new FakeTrack("audio") as unknown as MediaStreamTrack, undefined);
    expect(system.track).not.toBeNull();

    const both = mixAudio(
      new FakeTrack("audio") as unknown as MediaStreamTrack,
      new FakeTrack("audio") as unknown as MediaStreamTrack,
    );
    both.setMicrophoneMuted(true);
    both.setMicrophoneMuted(false);
    both.cleanup();
    const context = FakeAudioContext.instances.at(-1);
    expect(context?.gains).toEqual([0, 1]);
    expect(context?.connections).toEqual(["source", "source", "gain"]);
    expect(context?.closed).toBe(true);
  });

  it("вырезает область покадрово", async () => {
    const drawn: unknown[] = [];
    const written: unknown[] = [];
    let stopped = false;
    class Processor {
      readonly readable = new ReadableStream({
        start(controller) {
          controller.enqueue({ timestamp: 5, close: () => drawn.push("closed") });
          controller.close();
        },
      });
    }
    class Generator {
      readonly kind = "video";
      readonly writable = new WritableStream({ write: (frame) => void written.push(frame) });
      stop() {
        stopped = true;
      }
    }
    vi.stubGlobal("MediaStreamTrackProcessor", Processor);
    vi.stubGlobal("MediaStreamTrackGenerator", Generator);
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext() {
          return { drawImage: () => drawn.push("draw") };
        }
      },
    );
    vi.stubGlobal(
      "VideoFrame",
      class {
        constructor(
          readonly source: unknown,
          readonly init: { timestamp: number },
        ) {}
      },
    );
    const region = { x: 10, y: 20, width: 100, height: 50 };
    const cropped = await cropVideo({} as MediaStreamTrack, region, 30);
    await vi.waitFor(() => expect(written).toHaveLength(1));
    expect(drawn).toEqual(["draw", "closed"]);
    expect(written[0]).toMatchObject({ init: { timestamp: 5 } });
    cropped.cleanup();
    expect(stopped).toBe(true);
  });

  it("сообщает, если холст для области не дали", async () => {
    vi.stubGlobal("MediaStreamTrackProcessor", function Processor() {});
    vi.stubGlobal("MediaStreamTrackGenerator", function Generator() {});
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext() {
          return null;
        }
      },
    );
    await expect(
      cropVideo({} as MediaStreamTrack, { x: 0, y: 0, width: 2, height: 2 }, 30),
    ).rejects.toThrow(/холст/);
  });

  it("вырезает область через холст, где нет покадровой обработки", async () => {
    vi.useFakeTimers();
    installMediaStubs();
    stubVideoPlayback();
    const output = new FakeTrack("video");
    const calls: { name: string }[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return fakeContext2d(this, calls as never) as unknown as RenderingContext;
    } as HTMLCanvasElement["getContext"]);
    Object.defineProperty(HTMLCanvasElement.prototype, "captureStream", {
      configurable: true,
      value: () => new FakeStream([output]),
    });
    const cropped = await cropVideo(
      new FakeTrack("video") as never,
      { x: 0, y: 0, width: 4, height: 4 },
      10,
    );
    vi.advanceTimersByTime(250);
    expect(calls.filter((call) => call.name === "drawImage").length).toBe(3);
    cropped.cleanup();
    expect(output.readyState).toBe("ended");

    Object.defineProperty(HTMLCanvasElement.prototype, "captureStream", {
      configurable: true,
      value: () => new FakeStream([]),
    });
    await expect(
      cropVideo(new FakeTrack("video") as never, { x: 0, y: 0, width: 4, height: 4 }, 10),
    ).rejects.toThrow(/записать область/);

    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    await expect(
      cropVideo(new FakeTrack("video") as never, { x: 0, y: 0, width: 4, height: 4 }, 10),
    ).rejects.toThrow(/холст/);
    Reflect.deleteProperty(HTMLCanvasElement.prototype, "captureStream");
  });
});
