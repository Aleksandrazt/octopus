import { optional } from "@/lib/promises";

import type { Rect } from "../region";
import { MediaOutputError } from "../output";
import { playStream } from "../screen";

/** То, что надо остановить и освободить после записи */
export type Cleanup = () => void;

export interface Microphone {
  readonly id: string;
  readonly label: string;
}

/** Список микрофонов; названия браузер показывает после первого разрешения */
export async function listMicrophones(): Promise<Microphone[]> {
  if (!navigator.mediaDevices?.enumerateDevices) {
    return [];
  }
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((device) => device.kind === "audioinput" && device.deviceId !== "communications")
    .map((device, index) => ({
      id: device.deviceId === "default" ? "" : device.deviceId,
      label: device.label || `Микрофон ${index + 1}`,
    }));
}

/** Микрофон с шумодавом: голос чище, а звук компьютера идёт отдельной дорожкой без обработки */
export async function openMicrophone(deviceId: string): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  } catch (error) {
    throw new MediaOutputError("Нет доступа к микрофону: разреши его в настройках сайта", {
      cause: error,
    });
  }
}

interface MixedAudio {
  readonly track: MediaStreamTrack | null;
  /** Выключить и включить микрофон во время записи */
  readonly setMicrophoneMuted: (muted: boolean) => void;
  readonly cleanup: Cleanup;
}

/**
 * Свести звук компьютера и микрофон в одну дорожку: MediaRecorder пишет только одну.
 * Микрофон идёт через регулятор громкости, чтобы его можно было приглушить на ходу
 */
export function mixAudio(
  system: MediaStreamTrack | undefined,
  microphone: MediaStreamTrack | undefined,
): MixedAudio {
  if (!system && !microphone) {
    return { track: null, setMicrophoneMuted: () => undefined, cleanup: () => undefined };
  }
  const context = new AudioContext();
  // Контекст, созданный не сразу после щелчка, браузер может оставить приостановленным,
  // и тогда в запись пойдёт тишина
  void context.resume();
  const destination = context.createMediaStreamDestination();
  if (system) {
    context.createMediaStreamSource(new MediaStream([system])).connect(destination);
  }
  const micGain = context.createGain();
  if (microphone) {
    context.createMediaStreamSource(new MediaStream([microphone])).connect(micGain);
    micGain.connect(destination);
  }
  return {
    track: destination.stream.getAudioTracks()[0] ?? null,
    setMicrophoneMuted: (muted) => micGain.gain.setValueAtTime(muted ? 0 : 1, context.currentTime),
    cleanup: () => void context.close(),
  };
}

/** Обработчики кадров Chrome (Insertable Streams), которых нет в стандартных типах */
interface TrackProcessor {
  readonly readable: ReadableStream<VideoFrame>;
}
interface TrackGenerator extends MediaStreamTrack {
  readonly writable: WritableStream<VideoFrame>;
}
type ProcessorConstructor = new (init: { track: MediaStreamTrack }) => TrackProcessor;
type GeneratorConstructor = new (init: { kind: "video" }) => TrackGenerator;

function insertableStreams(): {
  Processor: ProcessorConstructor;
  Generator: GeneratorConstructor;
} | null {
  const Processor: unknown = Reflect.get(globalThis, "MediaStreamTrackProcessor");
  const Generator: unknown = Reflect.get(globalThis, "MediaStreamTrackGenerator");
  return typeof Processor === "function" && typeof Generator === "function"
    ? { Processor: Processor as ProcessorConstructor, Generator: Generator as GeneratorConstructor }
    : null;
}

interface CroppedVideo {
  readonly track: MediaStreamTrack;
  readonly cleanup: Cleanup;
}

/**
 * Вырезать область из видео экрана. Кадры режутся по мере поступления, без таймеров,
 * поэтому запись не замирает, когда вкладка «Осьминога» в фоне. Где этого нет, кадры
 * перерисовываются на холст — тогда вкладку лучше не сворачивать
 */
export async function cropVideo(
  track: MediaStreamTrack,
  region: Rect,
  frameRate: number,
): Promise<CroppedVideo> {
  const streams = insertableStreams();
  if (streams) {
    return cropWithFrames(track, region, streams);
  }
  return cropWithCanvas(track, region, frameRate);
}

function cropWithFrames(
  track: MediaStreamTrack,
  region: Rect,
  { Processor, Generator }: NonNullable<ReturnType<typeof insertableStreams>>,
): CroppedVideo {
  const processor = new Processor({ track });
  const generator = new Generator({ kind: "video" });
  const abort = new AbortController();
  // Кадр копируется на холст: кодеки браузера игнорируют visibleRect и пишут чёрное
  const canvas = new OffscreenCanvas(region.width, region.height);
  const context = canvas.getContext("2d");
  if (!context) {
    throw new MediaOutputError("Браузер не дал холст для записи области");
  }
  const transform = new TransformStream<VideoFrame, VideoFrame>({
    transform(frame, controller) {
      try {
        context.drawImage(
          frame,
          region.x,
          region.y,
          region.width,
          region.height,
          0,
          0,
          region.width,
          region.height,
        );
        controller.enqueue(new VideoFrame(canvas, { timestamp: frame.timestamp }));
      } finally {
        frame.close();
      }
    },
  });
  // Поток обрывается отменой при остановке записи: это штатный конец, а не сбой
  void optional(
    processor.readable
      .pipeThrough(transform, { signal: abort.signal })
      .pipeTo(generator.writable, { signal: abort.signal }),
  );
  return {
    track: generator,
    cleanup: () => {
      abort.abort();
      generator.stop();
    },
  };
}

async function cropWithCanvas(
  track: MediaStreamTrack,
  region: Rect,
  frameRate: number,
): Promise<CroppedVideo> {
  const video = await playStream(new MediaStream([track]));
  const canvas = document.createElement("canvas");
  canvas.width = region.width;
  canvas.height = region.height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new MediaOutputError("Браузер не дал холст для записи области");
  }
  const draw = () =>
    context.drawImage(
      video,
      region.x,
      region.y,
      region.width,
      region.height,
      0,
      0,
      region.width,
      region.height,
    );
  const timer = setInterval(draw, 1000 / frameRate);
  draw();
  const output = canvas.captureStream(frameRate).getVideoTracks()[0];
  if (!output) {
    clearInterval(timer);
    throw new MediaOutputError("Браузер не дал записать область");
  }
  return {
    track: output,
    cleanup: () => {
      clearInterval(timer);
      output.stop();
      video.srcObject = null;
    },
  };
}
