import { vi } from "vitest";

/**
 * Заглушки браузерных API для тестов раздела «Фото и видео»: jsdom не рисует на холсте,
 * не знает WebGL, MediaRecorder, AudioContext и захвата экрана. Заглушки запоминают
 * вызовы, чтобы тест мог проверить, что и как рисовалось
 */

export interface Call {
  readonly name: string;
  readonly args: ReadonlyArray<unknown>;
}

/** 2D-контекст, который записывает вызовы методов и принимает любые свойства */
export function fakeContext2d(canvas: HTMLCanvasElement, calls: Call[] = []) {
  const state: Record<string | symbol, unknown> = { canvas, calls };
  return new Proxy(state, {
    get(target, key) {
      if (key in target) {
        return target[key];
      }
      if (key === "getImageData") {
        return () => ({ data: new Uint8ClampedArray(4) });
      }
      if (typeof key === "string" && key === "then") {
        return undefined;
      }
      return (...args: unknown[]) => {
        calls.push({ name: String(key), args });
        return undefined;
      };
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D & { calls: Call[] };
}

/** WebGL-контекст: всё компилируется, константы — числа, вызовы записываются */
export function fakeWebGl(calls: Call[] = []) {
  const extension = { loseContext: () => calls.push({ name: "loseContext", args: [] }) };
  const values: Record<string, unknown> = {
    getParameter: () => 8192,
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    getExtension: () => extension,
    getShaderInfoLog: () => "",
    getProgramInfoLog: () => "",
  };
  return new Proxy(values, {
    get(target, key) {
      if (typeof key !== "string") {
        return undefined;
      }
      if (key in target) {
        return target[key];
      }
      if (/^[A-Z0-9_]+$/.test(key)) {
        return key.length;
      }
      return (...args: unknown[]) => {
        calls.push({ name: key, args });
        return key.startsWith("create") || key === "getUniformLocation" ? { key } : 0;
      };
    },
  }) as unknown as WebGLRenderingContext;
}

export interface CanvasStub {
  /** Все вызовы 2D-контекстов */
  readonly calls2d: Call[];
  /** Все вызовы WebGL */
  readonly callsGl: Call[];
  /** Отключить WebGL, как в браузере без аппаратного ускорения */
  disableWebGl: () => void;
}

/** Подменить getContext, toBlob и toDataURL у всех холстов */
export function installCanvasStub(): CanvasStub {
  const calls2d: Call[] = [];
  const callsGl: Call[] = [];
  let webgl = true;
  const contexts = new WeakMap<HTMLCanvasElement, unknown>();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
    kind: string,
  ) {
    if (kind === "webgl" && !webgl) {
      return null;
    }
    const existing = contexts.get(this);
    if (existing) {
      return existing as RenderingContext;
    }
    const context = kind === "webgl" ? fakeWebGl(callsGl) : fakeContext2d(this, calls2d);
    contexts.set(this, context);
    return context as unknown as RenderingContext;
  } as HTMLCanvasElement["getContext"]);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    callback: BlobCallback,
    type?: string,
  ) {
    callback(new Blob(["image"], { type: type ?? "image/png" }));
  });
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,AA");
  return {
    calls2d,
    callsGl,
    disableWebGl: () => {
      webgl = false;
    },
  };
}

/** Холст нужного размера вместо настоящей картинки */
export function fakePicture(width = 400, height = 300): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** createImageBitmap, который «расшифровывает» любой файл в холст 400×300 */
export function stubImageDecoding(size = { width: 400, height: 300 }) {
  const decode = vi.fn(async (blob: Blob) => {
    if (blob.type === "image/broken") {
      throw new DOMException("bad image", "InvalidStateError");
    }
    return fakePicture(size.width, size.height) as unknown as ImageBitmap;
  });
  vi.stubGlobal("createImageBitmap", decode);
  return decode;
}

/** Файл картинки для вставки и выбора */
export function imageFile(name = "shot.png", type = "image/png"): File {
  return new File(["image"], name, { type });
}

/** Видео-элемент, который «играет» поток и знает размер кадра */
export function stubVideoPlayback(size = { width: 1280, height: 720 }) {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", {
    configurable: true,
    get: () => size.width,
  });
  Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", {
    configurable: true,
    get: () => size.height,
  });
}

/** Дорожка медиапотока с событиями и настройками */
export class FakeTrack extends EventTarget {
  readyState: MediaStreamTrackState = "live";
  enabled = true;

  constructor(
    readonly kind: "audio" | "video",
    private readonly settings: MediaTrackSettings = {},
  ) {
    super();
  }

  getSettings(): MediaTrackSettings {
    return this.settings;
  }

  stop(): void {
    this.readyState = "ended";
  }

  /** Пользователь нажал «Закрыть доступ» на панели браузера */
  end(): void {
    this.stop();
    this.dispatchEvent(new Event("ended"));
  }
}

/** Медиапоток из заглушек дорожек */
export class FakeStream {
  constructor(readonly tracks: ReadonlyArray<FakeTrack | MediaStreamTrack> = []) {}

  getTracks() {
    return [...this.tracks];
  }

  getVideoTracks() {
    return this.tracks.filter((track) => track.kind === "video");
  }

  getAudioTracks() {
    return this.tracks.filter((track) => track.kind === "audio");
  }
}

/** MediaRecorder, который сразу отдаёт кусок записи и управляется тестом */
export class FakeRecorder extends EventTarget {
  static supported: (type: string) => boolean = () => true;
  static instances: FakeRecorder[] = [];

  state: RecordingState = "inactive";

  constructor(
    readonly stream: FakeStream,
    readonly options: MediaRecorderOptions = {},
  ) {
    super();
    FakeRecorder.instances.push(this);
  }

  static isTypeSupported(type: string): boolean {
    return FakeRecorder.supported(type);
  }

  start(): void {
    this.state = "recording";
    this.emitData();
  }

  pause(): void {
    this.state = "paused";
    this.dispatchEvent(new Event("pause"));
  }

  resume(): void {
    this.state = "recording";
    this.dispatchEvent(new Event("resume"));
  }

  stop(): void {
    this.state = "inactive";
    this.dispatchEvent(new Event("stop"));
  }

  private emitData() {
    const event = new Event("dataavailable") as Event & { data: Blob };
    Object.defineProperty(event, "data", {
      value: new Blob(["video"], { type: this.options.mimeType }),
    });
    this.dispatchEvent(event);
  }
}

/** AudioContext, который только запоминает соединения */
export class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  readonly connections: string[] = [];
  readonly currentTime = 0;
  readonly gains: number[] = [];
  closed = false;
  resumed = false;

  constructor() {
    FakeAudioContext.instances.push(this);
  }

  createMediaStreamDestination() {
    return { stream: new FakeStream([new FakeTrack("audio")]) };
  }

  createMediaStreamSource() {
    return { connect: () => this.connections.push("source") };
  }

  createMediaElementSource() {
    return { connect: () => this.connections.push("element") };
  }

  createGain() {
    return {
      connect: () => this.connections.push("gain"),
      gain: { setValueAtTime: (value: number) => this.gains.push(value) },
    };
  }

  async resume() {
    this.resumed = true;
  }

  async close() {
    this.closed = true;
  }
}

/** Подменить запись экрана целиком: выбор экрана, микрофон, MediaStream, MediaRecorder, звук */
export function installMediaStubs() {
  FakeRecorder.instances = [];
  FakeRecorder.supported = () => true;
  FakeAudioContext.instances = [];
  const screenVideo = new FakeTrack("video", { width: 1280, height: 720 });
  const screenAudio = new FakeTrack("audio");
  const getDisplayMedia = vi.fn(
    async () => new FakeStream([screenVideo, screenAudio]) as unknown as MediaStream,
  );
  const getUserMedia = vi.fn(
    async () => new FakeStream([new FakeTrack("audio")]) as unknown as MediaStream,
  );
  const enumerateDevices = vi.fn(async () => [
    { kind: "audioinput", deviceId: "default", label: "" },
    { kind: "audioinput", deviceId: "usb-mic", label: "USB-микрофон" },
    { kind: "videoinput", deviceId: "camera", label: "Камера" },
  ]);
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: navigator.clipboard,
    mediaDevices: {
      getDisplayMedia,
      getUserMedia,
      enumerateDevices,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
  });
  vi.stubGlobal("MediaStream", FakeStream);
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  vi.stubGlobal("AudioContext", FakeAudioContext);
  return { getDisplayMedia, getUserMedia, enumerateDevices, screenVideo, screenAudio };
}
