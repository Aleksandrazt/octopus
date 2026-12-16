import { z } from "zod";

import type { CaptureSurface } from "../screen";

export type VideoFormat = "mp4" | "webm";
export type FrameRate = 30 | 60;

/** Настройки записи, которые выбираются перед стартом и запоминаются */
export interface RecorderSettings {
  readonly surface: CaptureSurface;
  readonly systemAudio: boolean;
  readonly microphone: boolean;
  /** Пустая строка — микрофон по умолчанию */
  readonly microphoneId: string;
  /** После выбора экрана выделить область для записи */
  readonly region: boolean;
  readonly countdown: boolean;
  readonly frameRate: FrameRate;
  readonly format: VideoFormat;
}

export const DEFAULT_SETTINGS: RecorderSettings = {
  surface: "monitor",
  systemAudio: true,
  microphone: false,
  microphoneId: "",
  region: false,
  countdown: true,
  frameRate: 30,
  format: "mp4",
};

const SETTINGS_KEY = "media.recorder.settings";

/**
 * Сохранённые настройки проверяются по полям: значение, которого больше нет
 * (или испорченное вручную), заменяется значением по умолчанию, остальные сохраняются
 */
const settingsSchema = z
  .object({
    surface: z.enum(["monitor", "window", "browser"]).catch(DEFAULT_SETTINGS.surface),
    systemAudio: z.boolean().catch(DEFAULT_SETTINGS.systemAudio),
    microphone: z.boolean().catch(DEFAULT_SETTINGS.microphone),
    microphoneId: z.string().catch(DEFAULT_SETTINGS.microphoneId),
    region: z.boolean().catch(DEFAULT_SETTINGS.region),
    countdown: z.boolean().catch(DEFAULT_SETTINGS.countdown),
    frameRate: z.union([z.literal(30), z.literal(60)]).catch(DEFAULT_SETTINGS.frameRate),
    format: z.enum(["mp4", "webm"]).catch(DEFAULT_SETTINGS.format),
  })
  .catch(DEFAULT_SETTINGS);

export function loadSettings(): RecorderSettings {
  try {
    return settingsSchema.parse(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null"));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function storeSettings(settings: RecorderSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Без хранилища настройки живут до перезагрузки
  }
}

/** Кодеки по убыванию предпочтения: H.264 в MP4 открывается везде, VP9 в WebM — легче */
const MIME_CANDIDATES: Readonly<Record<VideoFormat, ReadonlyArray<string>>> = {
  mp4: [
    "video/mp4;codecs=avc1.640028,mp4a.40.2",
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4;codecs=avc1,opus",
    "video/mp4",
  ],
  webm: ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"],
};

const FALLBACK_FORMAT: Readonly<Record<VideoFormat, VideoFormat>> = { mp4: "webm", webm: "mp4" };

export interface MimeChoice {
  readonly mimeType: string;
  readonly format: VideoFormat;
}

/** Подобрать тип записи; если формат не поддерживается, взять другой */
export function chooseMimeType(
  format: VideoFormat,
  isSupported: (type: string) => boolean,
): MimeChoice | null {
  for (const candidate of [format, FALLBACK_FORMAT[format]]) {
    const mimeType = MIME_CANDIDATES[candidate].find(isSupported);
    if (mimeType) {
      return { mimeType, format: candidate };
    }
  }
  return null;
}

/** Расширение файла по типу записи */
export function extensionFor(mimeType: string): VideoFormat {
  return mimeType.startsWith("video/mp4") ? "mp4" : "webm";
}

/**
 * Битрейт по числу пикселей в секунду: около 0,1 бита на пиксель кадра даёт чёткий
 * текст на экране без огромных файлов. Не меньше 2 и не больше 40 Мбит/с
 */
export function videoBitrate(width: number, height: number, frameRate: number): number {
  const bits = width * height * frameRate * 0.1;
  return Math.round(Math.min(40_000_000, Math.max(2_000_000, bits)));
}

/** «1:05» или «1:02:03» */
export function formatDuration(milliseconds: number): string {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

/** Секунды с десятыми для подписей обрезки: «12,4 с» */
export function formatSeconds(seconds: number): string {
  return `${seconds.toLocaleString("ru-RU", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} с`;
}

/** Таймер записи без учёта пауз */
export interface Clock {
  readonly startedAt: number;
  /** Сколько уже записано до текущего отрезка */
  readonly accumulated: number;
  readonly paused: boolean;
}

export function startClock(now: number): Clock {
  return { startedAt: now, accumulated: 0, paused: false };
}

export function elapsed(clock: Clock, now: number): number {
  return clock.accumulated + (clock.paused ? 0 : now - clock.startedAt);
}

export function pauseClock(clock: Clock, now: number): Clock {
  return clock.paused ? clock : { startedAt: now, accumulated: elapsed(clock, now), paused: true };
}

export function resumeClock(clock: Clock, now: number): Clock {
  return clock.paused ? { ...clock, startedAt: now, paused: false } : clock;
}

/** Размер файла: «12,3 МБ» */
export function formatSize(bytes: number): string {
  const megabytes = bytes / 1024 / 1024;
  return megabytes >= 1
    ? `${megabytes.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} МБ`
    : `${Math.max(1, Math.round(bytes / 1024))} КБ`;
}
