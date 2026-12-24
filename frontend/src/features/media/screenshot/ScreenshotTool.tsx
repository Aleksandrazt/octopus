import { AppWindow, ClipboardPaste, Monitor, SquareDashedMousePointer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { InlineNotice } from "@/components/ui/Notice";
import { FileDropZone } from "@/components/ui/FileDropZone";
import { optionClassName } from "@/components/ui/styles";
import { errorText } from "@/lib/errors";
import { imagesOnly } from "@/lib/files";
import { isScreenshotRequest } from "@/lib/screenshotRequest";
import { useStoredFlag } from "@/lib/useStoredFlag";

import { readClipboardImage, useClipboardWatch } from "../clipboardWatch";
import { handOff } from "../handoff";
import { cropPicture, decodeImage, IMAGE_TYPES, type Picture } from "../images";
import { RegionSelector } from "../RegionSelector";
import { useHandoffPicture } from "../useHandoffPicture";
import {
  CAPTURE_UNSUPPORTED,
  CaptureCancelledError,
  captureScreenshot,
  isCaptureSupported,
} from "../screen";
import { Kbd, OpenFileButton } from "../controls";
import { AnnotationEditor } from "./AnnotationEditor";
import { CaptureCard, type CaptureMode, Countdown } from "./CaptureCard";

/** Этап работы со снимком */
type Stage =
  | { readonly kind: "start" }
  /** Открыто окно выбора экрана браузера */
  | { readonly kind: "preparing" }
  | { readonly kind: "countdown"; readonly left: number }
  | { readonly kind: "select"; readonly frame: HTMLCanvasElement }
  | { readonly kind: "edit"; readonly picture: Picture };

const REGION_MODE: CaptureMode = {
  id: "region",
  title: "Область",
  hint: "Выбери экран, затем протяни рамку",
  icon: SquareDashedMousePointer,
  surface: "monitor",
  selectRegion: true,
  needsDelay: true,
};

const CAPTURE_MODES: ReadonlyArray<CaptureMode> = [
  REGION_MODE,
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

/** Съёмка по Alt+S: просьба приходит в состоянии перехода и выполняется один раз */
function useCaptureRequest(onRequest: () => void) {
  const location = useLocation();
  const navigate = useNavigate();
  const handled = useRef<string | null>(null);
  const latest = useRef(onRequest);
  useEffect(() => {
    latest.current = onRequest;
  });

  useEffect(() => {
    if (!isScreenshotRequest(location.state) || handled.current === location.key) {
      return;
    }
    handled.current = location.key;
    // Без очистки обновление страницы снова открыло бы окно выбора экрана
    void navigate(location.pathname, { replace: true, state: null });
    latest.current();
  }, [location, navigate]);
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

  useCaptureRequest(() => {
    if (editing) {
      toast.info("Сначала закрой текущий снимок: пометки на нём пропали бы");
    } else if (stage.kind === "start" && isCaptureSupported()) {
      void capture(REGION_MODE);
    }
  });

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
          <p className="mt-2 text-sm text-muted">
            <Kbd>Alt</Kbd> <Kbd>S</Kbd> в любом разделе «Осьминога» сразу начинает снимок области.
          </p>
          {isCaptureSupported() ? (
            <>
              <div className="mt-5 grid gap-3 sm:grid-cols-3">
                {CAPTURE_MODES.map((mode) => (
                  <CaptureCard
                    key={mode.id}
                    mode={mode}
                    disabled={stage.kind !== "start"}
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
                      className={optionClassName(delay === seconds, "h-7 px-2.5 text-xs")}
                    >
                      {seconds ? `${seconds} с` : "сразу"}
                    </button>
                  ))}
                </div>
                <span className="text-xs text-faint">
                  за паузу успеешь переключиться на нужное окно
                </span>
              </div>
            </>
          ) : (
            // Съёмку экрана не предлагаем: кнопки без поддержки браузера ничего не сделают
            <InlineNotice tone="info" title="Снимок экрана недоступен" className="mt-5">
              {CAPTURE_UNSUPPORTED} Здесь можно вставить картинку из буфера или открыть файл.
            </InlineNotice>
          )}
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
                  className="size-4"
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
