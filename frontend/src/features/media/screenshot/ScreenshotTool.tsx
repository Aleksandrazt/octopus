import {
  AppWindow,
  ClipboardPaste,
  ImagePlus,
  Monitor,
  SquareDashedMousePointer,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { FileDropZone } from "@/components/ui/FileDropZone";
import { cn } from "@/lib/cn";
import { errorText } from "@/lib/errors";
import { imagesOnly } from "@/lib/files";
import { useStoredFlag } from "@/lib/useStoredFlag";

import { readClipboardImage, useClipboardWatch } from "../clipboardWatch";
import { handOff } from "../handoff";
import { cropPicture, decodeImage, IMAGE_TYPES, type Picture } from "../images";
import { RegionSelector } from "../RegionSelector";
import { useHandoffPicture } from "../useHandoffPicture";
import {
  CaptureCancelledError,
  captureScreenshot,
  isCaptureSupported,
  type CaptureSurface,
} from "../screen";
import { Kbd, OpenFileButton } from "../controls";
import { AnnotationEditor } from "./AnnotationEditor";

/** Этап работы со снимком */
type Stage =
  | { readonly kind: "start" }
  /** Открыто окно выбора экрана браузера */
  | { readonly kind: "preparing" }
  | { readonly kind: "countdown"; readonly left: number }
  | { readonly kind: "select"; readonly frame: HTMLCanvasElement }
  | { readonly kind: "edit"; readonly picture: Picture };

interface CaptureMode {
  readonly id: string;
  readonly title: string;
  readonly hint: string;
  readonly icon: LucideIcon;
  readonly surface: CaptureSurface;
  /** После снимка выделить область на застывшем кадре */
  readonly selectRegion: boolean;
  /** Окно браузер снимает, даже если оно перекрыто, поэтому пауза не нужна */
  readonly needsDelay: boolean;
}

const CAPTURE_MODES: ReadonlyArray<CaptureMode> = [
  {
    id: "region",
    title: "Область",
    hint: "Выбери экран, затем протяни рамку",
    icon: SquareDashedMousePointer,
    surface: "monitor",
    selectRegion: true,
    needsDelay: true,
  },
  {
    id: "window",
    title: "Окно",
    hint: "Снимок окна целиком, даже если оно под другими",
    icon: AppWindow,
    surface: "window",
    selectRegion: false,
    needsDelay: false,
  },
  {
    id: "screen",
    title: "Весь экран",
    hint: "Снимок экрана без выделения",
    icon: Monitor,
    surface: "monitor",
    selectRegion: false,
    needsDelay: true,
  },
];

const DELAYS = [0, 3, 5, 10] as const;
const DEFAULT_DELAY = 3;
const CLIPBOARD_WATCH_KEY = "media.screenshot.clipboard-watch";
const READY_TITLE = "📸 Снимок готов";

/** Пока пользователь в другом окне, заголовок вкладки сообщает, что снимок готов */
function announceReady() {
  if (document.hasFocus()) {
    return;
  }
  const original = document.title;
  document.title = READY_TITLE;
  window.addEventListener("focus", () => (document.title = original), { once: true });
}

/** Скриншоты: снять экран, окно или область, вставить из буфера и добавить пометки */
export function ScreenshotTool() {
  const [stage, setStage] = useState<Stage>({ kind: "start" });
  const [delay, setDelay] = useState<number>(DEFAULT_DELAY);
  const [watchClipboard, toggleWatch] = useStoredFlag(CLIPBOARD_WATCH_KEY, false);
  const navigate = useNavigate();
  const editing = stage.kind === "edit";

  const openImage = async (image: Blob) => {
    try {
      setStage({ kind: "edit", picture: await decodeImage(image) });
    } catch (error) {
      toast.error(errorText(error, "Не удалось открыть картинку"));
    }
  };

  const markSeen = useClipboardWatch(watchClipboard && !editing, (image) => void openImage(image));

  useHandoffPicture("screenshot", (picture) => setStage({ kind: "edit", picture }));

  const capture = async (mode: CaptureMode) => {
    const seconds = mode.needsDelay ? delay : 0;
    // Пока открыто окно выбора, повторный щелчок не должен открыть второе
    setStage({ kind: "preparing" });
    try {
      const frame = await captureScreenshot(mode.surface, seconds, (left) =>
        setStage({ kind: "countdown", left }),
      );
      announceReady();
      setStage(mode.selectRegion ? { kind: "select", frame } : { kind: "edit", picture: frame });
    } catch (error) {
      setStage({ kind: "start" });
      if (!(error instanceof CaptureCancelledError)) {
        toast.error(errorText(error, "Не удалось снять экран"));
      }
    }
  };

  const pasteFromClipboard = async () => {
    const image = await readClipboardImage();
    if (!image) {
      toast.error("В буфере нет картинки. Сделай снимок Win+Shift+S или Print Screen");
      return;
    }
    await markSeen(image);
    await openImage(image);
  };

  const onFiles = (files: File[]) => {
    const [image] = imagesOnly(files, IMAGE_TYPES);
    if (image) {
      void markSeen(image);
      void openImage(image);
    }
  };

  const openInPhotoEditor = (image: Blob) => {
    handOff("photo", image);
    void navigate("/media/photo");
  };

  if (stage.kind === "edit") {
    return (
      <AnnotationEditor
        picture={stage.picture}
        onClose={() => setStage({ kind: "start" })}
        onOpenInPhotoEditor={openInPhotoEditor}
      />
    );
  }

  return (
    <FileDropZone
      onFiles={onFiles}
      pasteAnywhere
      className="h-full overflow-y-auto"
      dropLabel="Отпусти, чтобы открыть"
    >
      <div className="mx-auto flex max-w-4xl flex-col gap-8 px-4 py-8 md:px-8">
        <section>
          <h2 className="text-xl font-semibold">Новый снимок</h2>
          <p className="mt-1 text-sm text-muted">
            После снимка откроется редактор: стрелки, рамки, подписи, шаги, маркер и скрытие
            личного. Готовое — Ctrl+C в буфер или Ctrl+S в папку.
          </p>
          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            {CAPTURE_MODES.map((mode) => (
              <CaptureCard
                key={mode.id}
                mode={mode}
                disabled={!isCaptureSupported() || stage.kind !== "start"}
                onClick={() => void capture(mode)}
              />
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">Пауза перед снимком экрана:</span>
            <div role="radiogroup" aria-label="Пауза перед снимком" className="flex gap-1">
              {DELAYS.map((seconds) => (
                <button
                  key={seconds}
                  type="button"
                  role="radio"
                  aria-checked={delay === seconds}
                  onClick={() => setDelay(seconds)}
                  className={cn(
                    "h-7 rounded-md border border-line px-2.5 text-xs",
                    delay === seconds
                      ? "border-accent bg-accent/15 text-ink"
                      : "text-muted hover:bg-raised",
                  )}
                >
                  {seconds ? `${seconds} с` : "сразу"}
                </button>
              ))}
            </div>
            <span className="text-xs text-faint">
              за паузу успеешь переключиться на нужное окно
            </span>
          </div>
        </section>

        <section className="rounded-xl border border-line bg-panel p-5">
          <div className="flex flex-wrap items-start gap-4">
            <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-raised">
              <ClipboardPaste className="size-5 text-muted" />
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="font-medium">Быстрее всего — снимок системы и вставка</h3>
              <p className="mt-1 text-sm text-muted">
                Нажми <Kbd>Win</Kbd> <Kbd>Shift</Kbd> <Kbd>S</Kbd> в любом приложении, выдели
                область, вернись сюда и нажми <Kbd>Ctrl</Kbd> <Kbd>V</Kbd>. Можно и перетащить файл
                на страницу.
              </p>
              <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={watchClipboard}
                  onChange={toggleWatch}
                  className="size-4 accent-accent"
                />
                Открывать новый снимок из буфера сам, когда возвращаюсь во вкладку
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void pasteFromClipboard()}>
                <ClipboardPaste className="size-4" />
                Из буфера
              </Button>
              <OpenFileButton onFiles={onFiles} />
            </div>
          </div>
        </section>

        {!isCaptureSupported() ? (
          <p role="alert" className="text-sm text-amber-300">
            Этот браузер не умеет снимать экран. Вставка из буфера и файлы работают.
          </p>
        ) : null}
      </div>

      {stage.kind === "countdown" ? <Countdown left={stage.left} /> : null}
      {stage.kind === "select" ? (
        <RegionSelector
          picture={stage.frame}
          purpose="она откроется в редакторе"
          onCancel={() => setStage({ kind: "start" })}
          onSelect={(region) =>
            setStage({
              kind: "edit",
              picture: region ? cropPicture(stage.frame, region) : stage.frame,
            })
          }
        />
      ) : null}
    </FileDropZone>
  );
}

function CaptureCard({
  mode,
  disabled,
  onClick,
}: {
  readonly mode: CaptureMode;
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  const Icon = mode.icon;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "group flex flex-col items-start gap-3 rounded-xl border border-line bg-panel p-4 text-left transition",
        "hover:-translate-y-0.5 hover:border-white/20 hover:bg-raised hover:shadow-xl hover:shadow-slate-400/10",
        "focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50",
      )}
    >
      <span className="inline-flex size-10 items-center justify-center rounded-lg bg-linear-to-br from-zinc-200 to-slate-500 text-slate-900 shadow-lg shadow-slate-400/20">
        <Icon className="size-5" />
      </span>
      <span>
        <span className="block font-medium">{mode.title}</span>
        <span className="mt-0.5 block text-xs text-muted">{mode.hint}</span>
      </span>
    </button>
  );
}

function Countdown({ left }: { readonly left: number }) {
  return (
    <div
      role="status"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/70 backdrop-blur-sm"
    >
      <ImagePlus className="size-8 text-white/70" />
      <span className="text-7xl font-bold text-white tabular-nums">{left}</span>
      <span className="text-sm text-white/80">Переключись на окно, которое нужно снять</span>
    </div>
  );
}
