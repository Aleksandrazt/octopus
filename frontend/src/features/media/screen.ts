import { createCanvas } from "./images";
import { MediaOutputError } from "./output";

/** Что предлагать первым в окне выбора браузера */
export type CaptureSurface = "monitor" | "window" | "browser";

interface ScreenRequest {
  readonly surface: CaptureSurface;
  readonly systemAudio?: boolean;
  readonly frameRate?: number;
  /** Оставить фокус на «Осьминоге»: после выбора окна браузер иначе переключается на него */
  readonly keepFocus?: boolean;
}

/** Поля getDisplayMedia, которых ещё нет в стандартной библиотеке TypeScript */
interface DisplayMediaOptions extends DisplayMediaStreamOptions {
  readonly systemAudio?: "include" | "exclude";
  readonly selfBrowserSurface?: "include" | "exclude";
  readonly surfaceSwitching?: "include" | "exclude";
  readonly monitorTypeSurfaces?: "include" | "exclude";
  readonly controller?: unknown;
}

/** Пользователь закрыл окно выбора экрана или запретил доступ */
export class CaptureCancelledError extends Error {
  override readonly name = "CaptureCancelledError";

  constructor() {
    super("Захват экрана отменён");
  }
}

/**
 * Почему съёмка экрана недоступна: так бывает на телефоне и в браузерах без
 * getDisplayMedia. Подпись видна на месте кнопок съёмки, а не после нажатия
 */
export const CAPTURE_UNSUPPORTED =
  "Этот браузер не умеет снимать экран — так бывает на телефоне. Открой «Осьминог» на компьютере в Chrome или Edge.";

export function isCaptureSupported(): boolean {
  return typeof navigator.mediaDevices?.getDisplayMedia === "function";
}

/** Звук системы без обработки: шумодав и эхоподавление портят музыку и голоса из видео */
const RAW_AUDIO = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
} as const;

function captureController(keepFocus: boolean | undefined): unknown {
  const Controller: unknown = Reflect.get(window, "CaptureController");
  if (!keepFocus || typeof Controller !== "function") {
    return undefined;
  }
  const controller: unknown = Reflect.construct(Controller, []);
  return controller;
}

function focusOwnTab(controller: unknown): void {
  const setFocus: unknown = controller && Reflect.get(controller, "setFocusBehavior");
  if (typeof setFocus === "function") {
    try {
      Reflect.apply(setFocus, controller, ["focus-capturing-application"]);
    } catch {
      // Для экрана целиком браузер фокус не переключает и отказывается его настраивать
    }
  }
}

/** Попросить доступ к экрану, окну или вкладке */
export async function requestScreen(request: ScreenRequest): Promise<MediaStream> {
  if (!isCaptureSupported()) {
    throw new MediaOutputError(CAPTURE_UNSUPPORTED);
  }
  const controller = captureController(request.keepFocus);
  const options: DisplayMediaOptions = {
    video: { displaySurface: request.surface, frameRate: request.frameRate },
    audio: request.systemAudio ? RAW_AUDIO : false,
    systemAudio: request.systemAudio ? "include" : "exclude",
    selfBrowserSurface: "exclude",
    surfaceSwitching: "include",
    monitorTypeSurfaces: "include",
    controller,
  };
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia(options);
    focusOwnTab(controller);
    return stream;
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotAllowedError") {
      throw new CaptureCancelledError();
    }
    throw new MediaOutputError("Не удалось получить доступ к экрану", { cause: error });
  }
}

export function stopStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/** Видео-элемент, который проигрывает поток без звука и без вывода на страницу */
export async function playStream(stream: MediaStream): Promise<HTMLVideoElement> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  await video.play();
  if (!video.videoWidth) {
    await new Promise((resolve) => video.addEventListener("resize", resolve, { once: true }));
  }
  return video;
}

/** Снять текущий кадр потока в холст полного разрешения */
export async function grabFrame(stream: MediaStream): Promise<HTMLCanvasElement> {
  const video = await playStream(stream);
  try {
    const { canvas, context } = createCanvas({
      width: video.videoWidth,
      height: video.videoHeight,
    });
    context.drawImage(video, 0, 0);
    return canvas;
  } finally {
    video.pause();
    video.srcObject = null;
  }
}

/** Снять экран один раз: выбор источника, пауза на переключение окна, кадр */
export async function captureScreenshot(
  surface: CaptureSurface,
  delaySeconds: number,
  onTick?: (secondsLeft: number) => void,
): Promise<HTMLCanvasElement> {
  const stream = await requestScreen({ surface, keepFocus: delaySeconds === 0 });
  try {
    for (let left = delaySeconds; left > 0; left -= 1) {
      onTick?.(left);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    return await grabFrame(stream);
  } finally {
    stopStream(stream);
  }
}
