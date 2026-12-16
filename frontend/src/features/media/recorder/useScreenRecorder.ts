import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { errorText } from "@/lib/errors";

import { MediaOutputError } from "../output";
import { evenRect, type Rect } from "../region";
import { CaptureCancelledError, grabFrame, requestScreen, stopStream } from "../screen";
import { cropVideo, mixAudio, openMicrophone, type Cleanup } from "./pipeline";
import {
  chooseMimeType,
  elapsed,
  formatDuration,
  pauseClock,
  resumeClock,
  startClock,
  videoBitrate,
  type Clock,
  type RecorderSettings,
} from "./recording";

/** Готовая запись */
export interface Recording {
  readonly blob: Blob;
  readonly url: string;
  readonly mimeType: string;
  readonly durationMs: number;
  readonly width: number;
  readonly height: number;
}

export type RecorderState =
  | { readonly kind: "idle" }
  | { readonly kind: "preparing" }
  | { readonly kind: "selecting"; readonly frame: HTMLCanvasElement }
  | { readonly kind: "countdown"; readonly left: number }
  | {
      readonly kind: "recording";
      readonly clock: Clock;
      readonly micMuted: boolean;
      readonly hasMic: boolean;
    }
  | { readonly kind: "done"; readonly recording: Recording };

const COUNTDOWN_SECONDS = 3;
const TICK_MS = 250;
const AUDIO_BITRATE = 160_000;
/** Как часто MediaRecorder отдаёт кусок записи: при сбое потеряется не больше секунды */
const CHUNK_MS = 1000;

/** Запущенная запись: всё, что нужно остановить и освободить */
interface Session {
  readonly cleanups: Cleanup[];
  recorder: MediaRecorder | null;
  setMicrophoneMuted: (muted: boolean) => void;
  size: { width: number; height: number };
  /** Отменили — запись не сохраняется */
  discarded: boolean;
  /** Время записи без пауз */
  clock: Clock;
}

function newSession(): Session {
  return {
    cleanups: [],
    recorder: null,
    setMicrophoneMuted: () => undefined,
    size: { width: 0, height: 0 },
    discarded: false,
    clock: startClock(Date.now()),
  };
}

function release(session: Session | null) {
  session?.cleanups
    .splice(0)
    .reverse()
    .forEach((cleanup) => cleanup());
}

/** Заголовок вкладки показывает ход записи: его видно на панели задач и во вкладках */
function useRecordingTitle(state: RecorderState, now: number) {
  const original = useRef<string | null>(null);
  useEffect(() => {
    const title = recordingTitle(state, now);
    if (title) {
      original.current ??= document.title;
      document.title = title;
    } else if (original.current !== null) {
      document.title = original.current;
      original.current = null;
    }
  }, [state, now]);
  useEffect(
    () => () => {
      if (original.current !== null) {
        document.title = original.current;
      }
    },
    [],
  );
}

function recordingTitle(state: RecorderState, now: number): string | null {
  if (state.kind === "recording") {
    const mark = state.clock.paused ? "⏸" : "🔴";
    return `${mark} ${formatDuration(elapsed(state.clock, now))} — запись`;
  }
  return state.kind === "countdown" ? `⏳ ${state.left} — запись` : null;
}

/**
 * Запись экрана: выбор источника, область, отсчёт, сведение звука, пауза, остановка.
 * Остановить можно и кнопкой «Закрыть доступ» на панели браузера
 */
export function useScreenRecorder() {
  const [state, setState] = useState<RecorderState>({ kind: "idle" });
  const [now, setNow] = useState(() => Date.now());
  const session = useRef<Session | null>(null);
  const regionChoice = useRef<((region: Rect | null | undefined) => void) | null>(null);
  const recordingUrl = state.kind === "done" ? state.recording.url : null;
  useRecordingTitle(state, now);

  useEffect(() => {
    if (state.kind !== "recording") {
      return undefined;
    }
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [state.kind]);

  useEffect(
    () => () => {
      if (recordingUrl) {
        URL.revokeObjectURL(recordingUrl);
      }
    },
    [recordingUrl],
  );

  useEffect(
    () => () => {
      if (session.current) {
        session.current.discarded = true;
        session.current.recorder?.stop();
        release(session.current);
      }
    },
    [],
  );

  const stop = useCallback(() => {
    const recorder = session.current?.recorder;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    }
  }, []);

  const awaitRegion = (frame: HTMLCanvasElement) =>
    new Promise<Rect | null | undefined>((resolve) => {
      regionChoice.current = resolve;
      setState({ kind: "selecting", frame });
    });

  const countdown = async () => {
    for (let left = COUNTDOWN_SECONDS; left > 0; left -= 1) {
      setState({ kind: "countdown", left });
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  };

  const startRecorder = (
    current: Session,
    stream: MediaStream,
    settings: RecorderSettings,
    hasMic: boolean,
  ) => {
    const choice = chooseMimeType(settings.format, (type) => MediaRecorder.isTypeSupported(type));
    if (!choice) {
      throw new MediaOutputError("Браузер не умеет записывать видео");
    }
    if (choice.format !== settings.format) {
      toast.info(
        `Браузер не пишет ${settings.format.toUpperCase()}, запись будет в ${choice.format.toUpperCase()}`,
      );
    }
    const { width, height } = current.size;
    const recorder = new MediaRecorder(stream, {
      mimeType: choice.mimeType,
      videoBitsPerSecond: videoBitrate(width, height, settings.frameRate),
      audioBitsPerSecond: AUDIO_BITRATE,
    });
    const chunks: Blob[] = [];
    current.clock = startClock(Date.now());
    recorder.addEventListener(
      "dataavailable",
      (event) => event.data.size && chunks.push(event.data),
    );
    recorder.addEventListener("stop", () => {
      release(current);
      session.current = null;
      if (current.discarded || !chunks.length) {
        setState({ kind: "idle" });
        return;
      }
      const blob = new Blob(chunks, { type: choice.mimeType });
      setState({
        kind: "done",
        recording: {
          blob,
          url: URL.createObjectURL(blob),
          mimeType: choice.mimeType,
          durationMs: elapsed(current.clock, Date.now()),
          width,
          height,
        },
      });
    });
    current.recorder = recorder;
    recorder.start(CHUNK_MS);
    setNow(Date.now());
    setState({ kind: "recording", clock: current.clock, micMuted: false, hasMic });
  };

  const start = async (settings: RecorderSettings) => {
    const current = newSession();
    session.current = current;
    setState({ kind: "preparing" });
    try {
      const display = await requestScreen({
        surface: settings.surface,
        systemAudio: settings.systemAudio,
        frameRate: settings.frameRate,
        keepFocus: settings.region,
      });
      current.cleanups.push(() => stopStream(display));
      const [videoTrack] = display.getVideoTracks();
      if (!videoTrack) {
        throw new MediaOutputError("Браузер не отдал видео экрана");
      }
      // «Закрыть доступ» на панели браузера: остановить запись или прервать выбор области
      videoTrack.addEventListener("ended", () => {
        cancelRegion();
        stop();
      });
      const systemTrack = display.getAudioTracks()[0];
      if (settings.systemAudio && !systemTrack) {
        toast.warning("Звук компьютера не пришёл: в окне выбора включи «Также поделиться звуком»");
      }

      const microphone = settings.microphone ? await openMicrophone(settings.microphoneId) : null;
      if (microphone) {
        current.cleanups.push(() => stopStream(microphone));
      }

      const { width = 0, height = 0 } = videoTrack.getSettings();
      current.size = { width, height };
      let outputVideo = videoTrack;
      if (settings.region) {
        const frame = await grabFrame(display);
        const region = await awaitRegion(frame);
        if (region === undefined) {
          throw new CaptureCancelledError();
        }
        if (region) {
          const even = evenRect(region);
          const cropped = await cropVideo(videoTrack, even, settings.frameRate);
          current.cleanups.push(cropped.cleanup);
          outputVideo = cropped.track;
          current.size = { width: even.width, height: even.height };
        } else {
          current.size = { width: frame.width, height: frame.height };
        }
      }

      if (settings.countdown) {
        await countdown();
      }
      if (session.current !== current || videoTrack.readyState === "ended") {
        throw new CaptureCancelledError();
      }

      const audio = mixAudio(systemTrack, microphone?.getAudioTracks()[0]);
      current.cleanups.push(audio.cleanup);
      current.setMicrophoneMuted = audio.setMicrophoneMuted;
      const stream = new MediaStream(audio.track ? [outputVideo, audio.track] : [outputVideo]);
      startRecorder(current, stream, settings, microphone !== null);
    } catch (error) {
      release(current);
      if (session.current === current) {
        session.current = null;
        setState({ kind: "idle" });
      }
      if (!(error instanceof CaptureCancelledError)) {
        toast.error(errorText(error, "Не удалось начать запись"));
      }
    }
  };

  const chooseRegion = (region: Rect | null) => {
    regionChoice.current?.(region);
    regionChoice.current = null;
  };

  const cancelRegion = () => {
    regionChoice.current?.(undefined);
    regionChoice.current = null;
  };

  const togglePause = () => {
    const current = session.current;
    if (state.kind !== "recording" || !current?.recorder) {
      return;
    }
    const at = Date.now();
    // Часы живут в сессии: по ним же считается длительность готовой записи
    if (current.clock.paused) {
      current.recorder.resume();
      current.clock = resumeClock(current.clock, at);
    } else {
      current.recorder.pause();
      current.clock = pauseClock(current.clock, at);
    }
    setState({ ...state, clock: current.clock });
    setNow(at);
  };

  const toggleMicrophone = () => {
    if (state.kind !== "recording" || !session.current) {
      return;
    }
    session.current.setMicrophoneMuted(!state.micMuted);
    setState({ ...state, micMuted: !state.micMuted });
  };

  /** Остановить без сохранения */
  const cancel = () => {
    const current = session.current;
    if (!current) {
      return;
    }
    current.discarded = true;
    if (current.recorder) {
      stop();
      return;
    }
    // Запись ещё не началась (идёт отсчёт): освобождаем экран и микрофон сразу
    release(current);
    session.current = null;
    setState({ kind: "idle" });
  };

  const reset = () => setState({ kind: "idle" });

  return {
    state,
    elapsedMs: state.kind === "recording" ? elapsed(state.clock, now) : 0,
    start,
    stop,
    cancel,
    togglePause,
    toggleMicrophone,
    chooseRegion,
    cancelRegion,
    reset,
  };
}
