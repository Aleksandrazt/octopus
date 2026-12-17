import {
  AppWindow,
  Circle,
  Mic,
  MicOff,
  Monitor,
  Pause,
  Play,
  Square,
  SquareDashedMousePointer,
  Timer,
  Volume2,
  X,
  Globe,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";

import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Field";
import { cn } from "@/lib/cn";

import { Segmented, Switch } from "../controls";
import { handOff } from "../handoff";
import { RegionSelector } from "../RegionSelector";
import { isCaptureSupported, type CaptureSurface } from "../screen";
import { listMicrophones, type Microphone } from "./pipeline";
import { RecordingResult } from "./RecordingResult";
import {
  formatDuration,
  loadSettings,
  storeSettings,
  type FrameRate,
  type RecorderSettings,
  type VideoFormat,
} from "./recording";
import { useScreenRecorder } from "./useScreenRecorder";

const SURFACES: ReadonlyArray<{
  readonly value: CaptureSurface;
  readonly title: string;
  readonly hint: string;
  readonly icon: LucideIcon;
}> = [
  { value: "monitor", title: "Экран", hint: "Всё, что на мониторе", icon: Monitor },
  { value: "window", title: "Окно", hint: "Одно приложение", icon: AppWindow },
  { value: "browser", title: "Вкладка", hint: "Страница браузера со звуком", icon: Globe },
];

const FRAME_RATES = [
  { value: 30, label: "30 к/с" },
  { value: 60, label: "60 к/с" },
] as const satisfies ReadonlyArray<{ value: FrameRate; label: string }>;

const FORMATS = [
  { value: "mp4", label: "MP4" },
  { value: "webm", label: "WebM" },
] as const satisfies ReadonlyArray<{ value: VideoFormat; label: string }>;

/** Настройки, которые запоминаются между записями */
function useSettings() {
  const [settings, setSettings] = useState(loadSettings);
  const update = (change: Partial<RecorderSettings>) =>
    setSettings((current) => {
      const next = { ...current, ...change };
      storeSettings(next);
      return next;
    });
  return [settings, update] as const;
}

/** Микрофоны; список обновляется, когда пользователь включает микрофон и подключает новый */
function useMicrophones(enabled: boolean) {
  const [microphones, setMicrophones] = useState<ReadonlyArray<Microphone>>([]);
  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    const refresh = () => void listMicrophones().then(setMicrophones, () => setMicrophones([]));
    refresh();
    navigator.mediaDevices?.addEventListener?.("devicechange", refresh);
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", refresh);
  }, [enabled]);
  return microphones;
}

/** Запись экрана: настройки, отсчёт, панель записи и готовый результат */
export function RecorderTool() {
  const [settings, update] = useSettings();
  const recorder = useScreenRecorder();
  const microphones = useMicrophones(settings.microphone);
  const navigate = useNavigate();
  const { state } = recorder;

  if (state.kind === "done") {
    return (
      <div className="h-full overflow-y-auto">
        <RecordingResult
          recording={state.recording}
          onNew={recorder.reset}
          onFrame={(image) => {
            handOff("screenshot", image);
            void navigate("/media/screenshot");
          }}
        />
      </div>
    );
  }

  if (state.kind === "recording") {
    return (
      <RecordingPanel
        elapsedMs={recorder.elapsedMs}
        paused={state.clock.paused}
        hasMic={state.hasMic}
        micMuted={state.micMuted}
        onPause={recorder.togglePause}
        onMic={recorder.toggleMicrophone}
        onStop={recorder.stop}
        onCancel={recorder.cancel}
      />
    );
  }

  const busy = state.kind !== "idle";

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8 md:px-8">
        <section>
          <h2 className="text-xl font-semibold">Что записывать</h2>
          <div role="radiogroup" aria-label="Источник" className="mt-4 grid gap-3 sm:grid-cols-3">
            {SURFACES.map(({ value, title, hint, icon: Icon }) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={settings.surface === value}
                onClick={() => update({ surface: value })}
                className={cn(
                  "flex items-center gap-3 rounded-xl border border-line bg-panel p-4 text-left transition hover:bg-raised",
                  "focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                  settings.surface === value && "border-red-400/60 bg-red-500/5",
                )}
              >
                <Icon
                  className={cn("size-6 text-muted", settings.surface === value && "text-red-300")}
                />
                <span>
                  <span className="block font-medium">{title}</span>
                  <span className="block text-xs text-muted">{hint}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="mt-3">
            <Switch
              checked={settings.region}
              onChange={(region) => update({ region })}
              label="Выделить область"
              hint="После выбора источника протянешь рамку — запишется только она"
              icon={<SquareDashedMousePointer className="size-4" />}
            />
          </div>
        </section>

        <section>
          <h2 className="text-xl font-semibold">Звук</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Switch
              checked={settings.systemAudio}
              onChange={(systemAudio) => update({ systemAudio })}
              label="Звук компьютера"
              hint="Работает для экрана и вкладки; у отдельного окна Windows звук не отдаёт"
              icon={<Volume2 className="size-4" />}
            />
            <div className="flex flex-col gap-2">
              <Switch
                checked={settings.microphone}
                onChange={(microphone) => update({ microphone })}
                label="Микрофон"
                hint="Голос с шумоподавлением; во время записи можно приглушить"
                icon={<Mic className="size-4" />}
              />
              {settings.microphone ? (
                <Select
                  aria-label="Микрофон"
                  value={settings.microphoneId}
                  onChange={(event) => update({ microphoneId: event.target.value })}
                >
                  {microphones.length ? null : <option value="">Микрофон по умолчанию</option>}
                  {microphones.map((microphone) => (
                    <option key={microphone.id || "default"} value={microphone.id}>
                      {microphone.label}
                    </option>
                  ))}
                </Select>
              ) : null}
            </div>
          </div>
        </section>

        <section className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-line bg-panel/60 p-4">
          <label className="flex items-center gap-2 text-sm text-muted">
            Формат
            <Segmented
              label="Формат"
              value={settings.format}
              options={FORMATS}
              onChange={(format) => update({ format })}
            />
          </label>
          <label className="flex items-center gap-2 text-sm text-muted">
            Плавность
            <Segmented
              label="Кадров в секунду"
              value={settings.frameRate}
              options={FRAME_RATES}
              onChange={(frameRate) => update({ frameRate })}
            />
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-muted">
            <input
              type="checkbox"
              checked={settings.countdown}
              onChange={(event) => update({ countdown: event.target.checked })}
              className="size-4 accent-accent"
            />
            <Timer className="size-4" />
            Отсчёт 3 секунды
          </label>
        </section>

        <div className="flex flex-col items-center gap-3 pt-2">
          <button
            type="button"
            disabled={busy || !isCaptureSupported()}
            onClick={() => void recorder.start(settings)}
            className={cn(
              "group inline-flex items-center gap-3 rounded-full bg-red-600 px-7 py-3 text-base font-semibold text-white shadow-xl shadow-red-600/30 transition",
              "hover:bg-red-500 hover:shadow-red-500/40 focus-visible:ring-2 focus-visible:ring-red-300 focus-visible:outline-none",
              "disabled:pointer-events-none disabled:opacity-50",
            )}
          >
            <Circle className="size-4 fill-white" />
            {state.kind === "preparing" ? "Выбери источник в окне браузера…" : "Начать запись"}
          </button>
          {!isCaptureSupported() ? (
            <p role="alert" className="text-sm text-amber-300">
              Этот браузер не умеет записывать экран: открой «Осьминог» в Chrome или Edge.
            </p>
          ) : (
            <p className="text-center text-xs text-faint">
              Вкладку можно свернуть — запись продолжится. Остановить можно и кнопкой «Закрыть
              доступ» на панели браузера.
            </p>
          )}
        </div>
      </div>

      {state.kind === "countdown" ? (
        <div
          role="status"
          className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-black/70 backdrop-blur-sm"
        >
          <span className="text-8xl font-bold text-white tabular-nums">{state.left}</span>
          <span className="text-sm text-white/80">Запись начнётся через {state.left} с</span>
          <Button variant="ghost" onClick={recorder.cancel} className="text-white/80">
            Отменить
          </Button>
        </div>
      ) : null}
      {state.kind === "selecting" ? (
        <RegionSelector
          picture={state.frame}
          purpose="запишется только она"
          onSelect={recorder.chooseRegion}
          onCancel={recorder.cancelRegion}
        />
      ) : null}
    </div>
  );
}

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
function RecordingPanel({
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
