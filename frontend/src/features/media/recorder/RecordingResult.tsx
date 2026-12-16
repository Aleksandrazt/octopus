import { Camera, Download, RotateCcw, Scissors } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { errorText } from "@/lib/errors";

import { createCanvas } from "../images";
import { canvasToBlob, saveBlob, savedMessage, timestampName } from "../output";
import { extensionFor, formatDuration, formatSeconds, formatSize } from "./recording";
import { trimRecording } from "./trim";
import type { Recording } from "./useScreenRecorder";

interface RecordingResultProps {
  readonly recording: Recording;
  readonly onNew: () => void;
  /** Отправить кадр в редактор скриншотов */
  readonly onFrame: (image: Blob) => void;
}

/** Шаг обрезки в секундах */
const TRIM_STEP = 0.1;

/**
 * У записи WebM из браузера нет длительности в заголовке, и проигрыватель не даёт
 * перематывать. Перемотка в далёкое будущее заставляет браузер дочитать файл и узнать её
 */
function fixUnknownDuration(video: HTMLVideoElement) {
  if (video.duration !== Infinity) {
    return;
  }
  video.addEventListener("timeupdate", () => (video.currentTime = 0), { once: true });
  video.currentTime = Number.MAX_SAFE_INTEGER;
}

/** Готовая запись: просмотр, обрезка начала и конца, сохранение и кадр в скриншоты */
export function RecordingResult({ recording, onNew, onFrame }: RecordingResultProps) {
  const video = useRef<HTMLVideoElement>(null);
  const duration = Math.max(TRIM_STEP, Math.round(recording.durationMs / 100) / 10);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(duration);
  const [progress, setProgress] = useState<number | null>(null);
  const abort = useRef<AbortController | null>(null);
  const trimmed = start > 0 || end < duration;
  const extension = extensionFor(recording.mimeType);

  useEffect(() => () => abort.current?.abort(), []);

  // Предпросмотр не выходит за выбранный отрезок
  const onTimeUpdate = () => {
    const element = video.current;
    if (element && trimmed && element.currentTime >= end) {
      element.pause();
      element.currentTime = start;
    }
  };

  const seek = (seconds: number) => {
    if (video.current) {
      video.current.currentTime = seconds;
    }
  };

  const save = async () => {
    const fileName = timestampName("Запись экрана", extension);
    try {
      let blob = recording.blob;
      if (trimmed) {
        abort.current = new AbortController();
        setProgress(0);
        blob = await trimRecording(
          recording.blob,
          start,
          end,
          recording.mimeType,
          setProgress,
          abort.current.signal,
        );
      }
      toast.success(savedMessage(await saveBlob(blob, fileName), fileName));
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        toast.error(errorText(error, "Не удалось сохранить запись"));
      }
    } finally {
      setProgress(null);
      abort.current = null;
    }
  };

  const grabFrame = async () => {
    const element = video.current;
    if (!element?.videoWidth) {
      return;
    }
    const { canvas, context } = createCanvas({
      width: element.videoWidth,
      height: element.videoHeight,
    });
    context.drawImage(element, 0, 0);
    onFrame(await canvasToBlob(canvas));
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5 px-4 py-6 md:px-8">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold">Запись готова</h2>
        <span className="text-sm text-muted">
          {formatDuration(recording.durationMs)} · {recording.width} × {recording.height} ·{" "}
          {extension.toUpperCase()} · {formatSize(recording.blob.size)}
        </span>
      </div>

      <video
        ref={video}
        src={recording.url}
        controls
        playsInline
        aria-label="Просмотр записи"
        onLoadedMetadata={(event) => fixUnknownDuration(event.currentTarget)}
        onTimeUpdate={onTimeUpdate}
        className="max-h-[60vh] w-full rounded-xl border border-line bg-black shadow-2xl"
      />

      <section className="rounded-xl border border-line bg-panel p-4">
        <div className="mb-3 flex items-center gap-2 text-sm font-medium">
          <Scissors className="size-4 text-muted" />
          Обрезка
          <span className="ml-auto font-mono text-xs text-muted">
            {formatSeconds(start)} — {formatSeconds(end)} · итог {formatSeconds(end - start)}
          </span>
        </div>
        <TrimRange
          duration={duration}
          start={start}
          end={end}
          onStart={(value) => {
            setStart(Math.min(value, end - TRIM_STEP));
            seek(value);
          }}
          onEnd={(value) => {
            setEnd(Math.max(value, start + TRIM_STEP));
            seek(value);
          }}
        />
        {trimmed ? (
          <p className="mt-2 text-xs text-faint">
            При сохранении отрезок перезапишется — это займёт {formatSeconds(end - start)}.
          </p>
        ) : null}
      </section>

      <div className="flex flex-wrap items-center gap-2">
        {progress === null ? (
          <Button variant="primary" onClick={() => void save()}>
            <Download className="size-4" />
            {trimmed ? "Обрезать и сохранить" : "Сохранить"}
          </Button>
        ) : (
          <div className="flex items-center gap-3">
            <div
              role="progressbar"
              aria-label="Обрезка"
              aria-valuenow={Math.round(progress * 100)}
              className="h-2 w-48 overflow-hidden rounded-full bg-line"
            >
              <div
                className="h-full bg-accent transition-[width]"
                style={{ width: `${progress * 100}%` }}
              />
            </div>
            <Button variant="ghost" onClick={() => abort.current?.abort()}>
              Отменить
            </Button>
          </div>
        )}
        <Button
          onClick={() => void grabFrame()}
          title="Текущий кадр откроется в редакторе скриншотов"
        >
          <Camera className="size-4" />
          Кадр в скриншот
        </Button>
        <Button variant="ghost" onClick={onNew} className="ml-auto">
          <RotateCcw className="size-4" />
          Новая запись
        </Button>
      </div>
    </div>
  );
}

interface TrimRangeProps {
  readonly duration: number;
  readonly start: number;
  readonly end: number;
  readonly onStart: (value: number) => void;
  readonly onEnd: (value: number) => void;
}

/** Два бегунка на одной дорожке: начало и конец отрезка */
function TrimRange({ duration, start, end, onStart, onEnd }: TrimRangeProps) {
  const percent = (value: number) => `${(value / duration) * 100}%`;
  const thumb =
    "slider-thumb pointer-events-none absolute inset-0 w-full appearance-none bg-transparent [&::-webkit-slider-thumb]:pointer-events-auto [&::-moz-range-thumb]:pointer-events-auto";
  return (
    <div className="relative h-6">
      <div className="absolute top-1/2 h-1.5 w-full -translate-y-1/2 rounded-full bg-line" />
      <div
        className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-accent"
        style={{ left: percent(start), width: percent(end - start) }}
      />
      <input
        type="range"
        aria-label="Начало"
        min={0}
        max={duration}
        step={TRIM_STEP}
        value={start}
        onChange={(event) => onStart(Number(event.target.value))}
        className={thumb}
      />
      <input
        type="range"
        aria-label="Конец"
        min={0}
        max={duration}
        step={TRIM_STEP}
        value={end}
        onChange={(event) => onEnd(Number(event.target.value))}
        className={thumb}
      />
    </div>
  );
}
