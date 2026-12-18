import { Mic, MicOff, Pause, Play, Square, X } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

import { formatDuration } from "./recording";

interface RecordingPanelProps {
  readonly elapsedMs: number;
  readonly paused: boolean;
  readonly hasMic: boolean;
  readonly micMuted: boolean;
  readonly onPause: () => void;
  readonly onMic: () => void;
  readonly onStop: () => void;
  readonly onCancel: () => void;
}
/** Большой таймер и кнопки управления во время записи */
export function RecordingPanel({
  elapsedMs,
  paused,
  hasMic,
  micMuted,
  onPause,
  onMic,
  onStop,
  onCancel,
}: RecordingPanelProps) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-8 px-4">
      <div className="flex flex-col items-center gap-3">
        <span className="flex items-center gap-2 text-sm font-medium text-red-300">
          <span className={cn("size-2.5 rounded-full bg-red-500", !paused && "animate-pulse")} />
          {paused ? "Пауза" : "Идёт запись"}
        </span>
        <span
          role="timer"
          aria-label="Длительность записи"
          className="font-mono text-7xl font-semibold tabular-nums"
        >
          {formatDuration(elapsedMs)}
        </span>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <Button onClick={onPause} className="h-10 px-4">
          {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
          {paused ? "Продолжить" : "Пауза"}
        </Button>
        {hasMic ? (
          <Button
            onClick={onMic}
            aria-pressed={micMuted}
            className={cn("h-10 px-4", micMuted && "border-amber-400/60 text-amber-200")}
          >
            {micMuted ? <MicOff className="size-4" /> : <Mic className="size-4" />}
            {micMuted ? "Включить микрофон" : "Выключить микрофон"}
          </Button>
        ) : null}
        <Button variant="danger" onClick={onStop} className="h-10 px-5">
          <Square className="size-4 fill-white" />
          Остановить
        </Button>
        <Button variant="ghost" onClick={onCancel} className="h-10">
          <X className="size-4" />
          Отменить
        </Button>
      </div>
      <p className="max-w-md text-center text-xs text-faint">
        Можно переключиться на другие окна — таймер виден в заголовке вкладки.
      </p>
    </div>
  );
}
