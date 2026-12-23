import { Copy, Download, LayoutGrid, Redo2, Undo2 } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { toast } from "sonner";

import { Button, IconButton } from "@/components/ui/Button";
import { DropHint, FileDropZone } from "@/components/ui/FileDropZone";
import { errorText } from "@/lib/errors";
import { imagesOnly } from "@/lib/files";

import { AppImagesButton } from "../AppImagesButton";
import { OpenFileButton, Segmented } from "../controls";
import { useHistory, type CoalesceMode } from "../history";
import { decodeImage, IMAGE_TYPES, pictureSize, type Picture } from "../images";
import { canvasToBlob, copyImage, saveBlob, savedMessage, timestampName } from "../output";
import type { Rect } from "../region";
import { EXPORT_QUALITY, extensionOf, type ExportFormat } from "../photo/exportFormats";
import { FormatPicker } from "../photo/PhotoPanels";
import { useEditorKeys } from "../photo/useEditorKeys";
import { CENTERED, clamp, panFraming, type Framing } from "./layouts";
import { CaptionsPanel, LayoutPanel, PhotosPanel, type CollagePhoto } from "./CollagePanels";
import { drawCollage, renderCollage, type CollageGeometry } from "./renderer";
import {
  fillEmpty,
  forgetPhoto,
  INITIAL_SCENE,
  newCaption,
  slotsOf,
  swapSlots,
  withSlot,
  type Caption,
  type CollageScene,
} from "./scene";

/** Во сколько раз файл крупнее макета: 2160 точек по ширине — чётко и в ленте, и на печати */
const EXPORT_SCALE = 2;

const PANELS = [
  { value: "layout", label: "Сетка" },
  { value: "photos", label: "Фото" },
  { value: "captions", label: "Подписи" },
] as const;
type Panel = (typeof PANELS)[number]["value"];

type Selection =
  | { readonly kind: "cell"; readonly index: number }
  | { readonly kind: "caption"; readonly id: number };

/** Что тянут мышью: подпись или фото внутри ячейки */
interface Drag {
  /** Ключ жеста: всё перетаскивание от нажатия до отпускания — один шаг отмены */
  readonly gesture: string;
  readonly selection: Selection;
  readonly lastX: number;
  readonly lastY: number;
}

interface LoadedPhoto extends CollagePhoto {
  readonly picture: Picture;
}

/** Коллаж по стандартной сетке с рамкой, фоном и подписями */
export function CollageTool() {
  const [photos, setPhotos] = useState<ReadonlyArray<LoadedPhoto>>([]);
  const nextId = useRef(1);
  const history = useHistory<CollageScene>(INITIAL_SCENE);
  const scene = history.value;
  const [panel, setPanel] = useState<Panel>("layout");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [format, setFormat] = useState<ExportFormat>("image/jpeg");

  const addFiles = async (files: File[]) => {
    const images = imagesOnly(files, IMAGE_TYPES);
    const loaded: LoadedPhoto[] = [];
    for (const file of images) {
      try {
        loaded.push({
          id: nextId.current++,
          name: file.name,
          url: URL.createObjectURL(file),
          picture: await decodeImage(file),
        });
      } catch (error) {
        toast.error(`${file.name}: ${errorText(error, "не удалось открыть")}`);
      }
    }
    if (loaded.length) {
      setPhotos((current) => [...current, ...loaded]);
      history.push((current) =>
        fillEmpty(
          current,
          loaded.map(({ id }) => id),
        ),
      );
    }
  };
  const onFiles = (files: File[]) => void addFiles(files);

  // Адреса миниатюр живут, пока открыт инструмент
  const urls = useRef<string[]>([]);
  useEffect(() => {
    urls.current = photos.map(({ url }) => url);
  });
  useEffect(() => () => urls.current.forEach((url) => URL.revokeObjectURL(url)), []);

  if (!photos.length) {
    return <StartScreen onFiles={onFiles} />;
  }

  return (
    <FileDropZone
      onFiles={onFiles}
      pasteAnywhere
      className="h-full"
      dropLabel="Отпусти, чтобы добавить фото"
    >
      <Editor
        photos={photos}
        scene={scene}
        history={history}
        panel={panel}
        onPanel={setPanel}
        selection={selection}
        onSelect={setSelection}
        format={format}
        onFormat={setFormat}
        onFiles={onFiles}
        onRemovePhoto={(id) => {
          const removed = photos.find((photo) => photo.id === id);
          if (removed) {
            URL.revokeObjectURL(removed.url);
          }
          setPhotos((current) => current.filter((photo) => photo.id !== id));
          history.push((current) => forgetPhoto(current, id));
        }}
      />
    </FileDropZone>
  );
}

function StartScreen({ onFiles }: { readonly onFiles: (files: File[]) => void }) {
  return (
    <FileDropZone
      onFiles={onFiles}
      pasteAnywhere
      className="h-full overflow-y-auto"
      dropLabel="Отпусти, чтобы собрать коллаж"
    >
      <div className="mx-auto flex max-w-3xl flex-col items-center gap-6 px-4 py-12 text-center md:px-8">
        <span className="inline-flex size-16 items-center justify-center rounded-2xl bg-linear-to-br from-section-media to-section-media-deep text-canvas shadow-xl shadow-section-media-deep/20">
          <LayoutGrid className="size-8" />
        </span>
        <div>
          <h2 className="text-2xl font-semibold">Собери коллаж</h2>
          <p className="mt-2 text-muted">
            Стандартные сетки для поста и сторис, рамка, скругление и фон, красивые подписи поверх
            фото. Исходные файлы не меняются.
          </p>
        </div>
        <div className="flex flex-col items-center gap-2">
          <div className="flex flex-wrap justify-center gap-2">
            <OpenFileButton onFiles={onFiles} label="Выбрать фото" variant="primary" multiple />
            <AppImagesButton onFiles={onFiles} multiple />
          </div>
          <DropHint />
        </div>
      </div>
    </FileDropZone>
  );
}

interface EditorProps {
  readonly photos: ReadonlyArray<LoadedPhoto>;
  readonly scene: CollageScene;
  readonly history: ReturnType<typeof useHistory<CollageScene>>;
  readonly panel: Panel;
  readonly onPanel: (panel: Panel) => void;
  readonly selection: Selection | null;
  readonly onSelect: (selection: Selection | null) => void;
  readonly format: ExportFormat;
  readonly onFormat: (format: ExportFormat) => void;
  readonly onFiles: (files: File[]) => void;
  readonly onRemovePhoto: (id: number) => void;
}

function Editor({
  photos,
  scene,
  history,
  panel,
  onPanel,
  selection,
  onSelect,
  format,
  onFormat,
  onFiles,
  onRemovePhoto,
}: EditorProps) {
  const { push } = history;
  const pictures = new Map(photos.map(({ id, picture }) => [id, picture]));
  const slots = slotsOf(scene);
  const selectedCell = selection?.kind === "cell" ? selection.index : null;
  const selectedCaption =
    selection?.kind === "caption"
      ? scene.captions.find((caption) => caption.id === selection.id)
      : undefined;

  const exportBlob = (type: ExportFormat) =>
    canvasToBlob(renderCollage(scene, pictures, EXPORT_SCALE), type, EXPORT_QUALITY);

  const run = async (action: () => Promise<string>) => {
    try {
      toast.success(await action());
    } catch (failure) {
      toast.error(errorText(failure, "Не получилось"));
    }
  };
  const save = () =>
    run(async () => {
      const name = timestampName("Коллаж", extensionOf(format));
      return savedMessage(await saveBlob(await exportBlob(format), name), name);
    });
  const copy = () =>
    run(async () => {
      await copyImage(await exportBlob("image/png"));
      return "Коллаж скопирован в буфер";
    });
  useEditorKeys({ undo: history.undo, redo: history.redo, save, copy, compare: () => undefined });

  const changeCaption = useCallback(
    (id: number, changes: Partial<Caption>, key?: string, mode?: CoalesceMode) =>
      push(
        (current) => ({
          ...current,
          captions: current.captions.map((caption) =>
            caption.id === id ? { ...caption, ...changes } : caption,
          ),
        }),
        key ?? null,
        mode,
      ),
    [push],
  );

  const addCaption = () => {
    const id = Math.max(0, ...scene.captions.map((caption) => caption.id)) + 1;
    push((current) => ({ ...current, captions: [...current.captions, newCaption(id)] }));
    onSelect({ kind: "caption", id });
  };

  const pick = (photo: number) => {
    const target = selectedCell ?? slots.findIndex((slot) => slot.photo === null);
    if (target < 0) {
      toast.info("Свободных ячеек нет: выбери ячейку на коллаже");
      return;
    }
    push((current) => withSlot(current, target, { photo, framing: CENTERED }));
    onSelect({ kind: "cell", index: target });
  };

  const selectOnCanvas = (next: Selection | null) => {
    onSelect(next);
    if (next) {
      onPanel(next.kind === "caption" ? "captions" : "photos");
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1 border-b border-line bg-sidebar px-3 py-2">
        <IconButton label="Отменить (Ctrl+Z)" onClick={history.undo} disabled={!history.canUndo}>
          <Undo2 className="size-4" />
        </IconButton>
        <IconButton label="Повторить (Ctrl+Y)" onClick={history.redo} disabled={!history.canRedo}>
          <Redo2 className="size-4" />
        </IconButton>
        <OpenFileButton onFiles={onFiles} label="Добавить фото" multiple />
        <AppImagesButton onFiles={onFiles} multiple />
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <FormatPicker value={format} onChange={onFormat} />
          <IconButton
            variant="secondary"
            label="Копировать"
            title="Копировать (Ctrl+C)"
            onClick={() => void copy()}
          >
            <Copy className="size-4" />
          </IconButton>
          <Button variant="primary" onClick={() => void save()} title="Ctrl+S">
            <Download className="size-4" />
            Сохранить
          </Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black/40 p-6">
          <Preview
            scene={scene}
            pictures={pictures}
            selection={selection}
            onSelect={selectOnCanvas}
            onFraming={(index, framing, gesture) =>
              push(
                (current) => {
                  const slot = slotsOf(current)[index];
                  return slot ? withSlot(current, index, { ...slot, framing }) : current;
                },
                gesture,
                "gesture",
              )
            }
            onMoveCaption={(id, x, y, gesture) => changeCaption(id, { x, y }, gesture, "gesture")}
          />
        </div>

        <aside className="flex max-h-[45vh] w-full shrink-0 flex-col border-t border-line bg-panel lg:max-h-none lg:w-80 lg:border-t-0 lg:border-l">
          <div className="p-3">
            <Segmented
              label="Панель"
              value={panel}
              options={PANELS}
              onChange={onPanel}
              className="w-full"
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
            {panel === "layout" ? (
              <LayoutPanel
                scene={scene}
                onLayout={(layoutId) => {
                  push((current) => ({ ...current, layoutId }));
                  onSelect(null);
                }}
                onAspect={(aspect) => push((current) => ({ ...current, aspect }))}
                onGap={(gap) => push((current) => ({ ...current, gap }), "gap")}
                onRadius={(radius) => push((current) => ({ ...current, radius }), "radius")}
                onBackground={(background) =>
                  push((current) => ({ ...current, background }), "background")
                }
              />
            ) : null}
            {panel === "photos" ? (
              <PhotosPanel
                photos={photos}
                slots={slots}
                selectedCell={selectedCell}
                onPick={pick}
                onRemovePhoto={onRemovePhoto}
                onFraming={(framing) => {
                  if (selectedCell === null) {
                    return;
                  }
                  push((current) => {
                    const slot = slotsOf(current)[selectedCell];
                    return slot ? withSlot(current, selectedCell, { ...slot, framing }) : current;
                  }, `zoom-${selectedCell}`);
                }}
                onClearCell={() => {
                  if (selectedCell !== null) {
                    push((current) =>
                      withSlot(current, selectedCell, { photo: null, framing: CENTERED }),
                    );
                  }
                }}
                onMoveCell={(direction) => {
                  if (selectedCell === null) {
                    return;
                  }
                  const target = selectedCell + direction;
                  push((current) => swapSlots(current, selectedCell, target));
                  onSelect({ kind: "cell", index: target });
                }}
              />
            ) : null}
            {panel === "captions" ? (
              <CaptionsPanel
                captions={scene.captions}
                selected={selectedCaption}
                onAdd={addCaption}
                onSelect={(id) => onSelect({ kind: "caption", id })}
                onChange={(changes, key) => {
                  if (selectedCaption) {
                    changeCaption(selectedCaption.id, changes, key);
                  }
                }}
                onRemove={(id) => {
                  push((current) => ({
                    ...current,
                    captions: current.captions.filter((caption) => caption.id !== id),
                  }));
                  onSelect(null);
                }}
              />
            ) : null}
          </div>
        </aside>
      </div>
    </div>
  );
}

interface PreviewProps {
  readonly scene: CollageScene;
  readonly pictures: ReadonlyMap<number, Picture>;
  readonly selection: Selection | null;
  readonly onSelect: (selection: Selection | null) => void;
  /** Новое кадрирование фото в ячейке после перетаскивания */
  readonly onFraming: (index: number, framing: Framing, gesture: string) => void;
  /** Поставить центр подписи в точку, заданную долями холста */
  readonly onMoveCaption: (id: number, x: number, y: number, gesture: string) => void;
}

/** Холст коллажа: щелчок выбирает ячейку или подпись, перетаскивание двигает их */
function Preview({ scene, pictures, selection, onSelect, onFraming, onMoveCaption }: PreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [geometry, setGeometry] = useState<CollageGeometry | null>(null);
  const drag = useRef<Drag | null>(null);
  const gestures = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) {
      return;
    }
    const size = { width: canvas.width, height: canvas.height };
    const drawn = drawCollage(context, scene, pictures, { placeholders: true });
    if (size.width !== drawn.size.width || size.height !== drawn.size.height) {
      // Холст сменил размер и очистился: рисуем ещё раз в новом формате
      canvas.width = drawn.size.width;
      canvas.height = drawn.size.height;
      drawCollage(context, scene, pictures, { placeholders: true });
    }
    setGeometry(drawn);
  }, [scene, pictures]);

  /** Точка указателя в пикселях макета */
  const toLayout = (event: ReactPointerEvent) => {
    const box = event.currentTarget.getBoundingClientRect();
    const size = geometry?.size ?? { width: 1, height: 1 };
    return {
      x: ((event.clientX - box.left) / (box.width || 1)) * size.width,
      y: ((event.clientY - box.top) / (box.height || 1)) * size.height,
    };
  };

  const hitTest = (x: number, y: number): Selection | null => {
    if (!geometry) {
      return null;
    }
    const inside = (rect: Rect) =>
      x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
    // Подписи лежат поверх фото: верхняя — последняя
    for (let index = geometry.captions.length - 1; index >= 0; index -= 1) {
      const box = geometry.captions[index];
      const caption = scene.captions[index];
      if (box && caption && inside(box)) {
        return { kind: "caption", id: caption.id };
      }
    }
    const cell = geometry.cells.findIndex(inside);
    return cell < 0 ? null : { kind: "cell", index: cell };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const point = toLayout(event);
    const hit = hitTest(point.x, point.y);
    onSelect(hit);
    if (hit) {
      event.currentTarget.setPointerCapture?.(event.pointerId);
      gestures.current += 1;
      drag.current = {
        gesture: `drag-${gestures.current}`,
        selection: hit,
        lastX: point.x,
        lastY: point.y,
      };
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || !geometry) {
      return;
    }
    const point = toLayout(event);
    const delta = { width: point.x - current.lastX, height: point.y - current.lastY };
    drag.current = { ...current, lastX: point.x, lastY: point.y };
    if (current.selection.kind === "cell") {
      const { index } = current.selection;
      const slot = slotsOf(scene)[index];
      const picture = slot?.photo === null ? undefined : pictures.get(slot?.photo ?? -1);
      const cell = geometry.cells[index];
      if (slot && picture && cell) {
        onFraming(
          index,
          panFraming(pictureSize(picture), cell, slot.framing, delta),
          current.gesture,
        );
      }
      return;
    }
    const { id } = current.selection;
    const caption = scene.captions.find((item) => item.id === id);
    if (caption) {
      onMoveCaption(
        id,
        clamp(caption.x + delta.width / geometry.size.width, 0, 1),
        clamp(caption.y + delta.height / geometry.size.height, 0, 1),
        current.gesture,
      );
    }
  };

  const endDrag = () => {
    drag.current = null;
  };

  const highlight = geometry ? selectionRect(geometry, scene, selection) : null;

  return (
    <div className="relative max-h-full max-w-full">
      <canvas
        ref={canvasRef}
        aria-label="Коллаж"
        className="block max-h-[calc(100vh-10rem)] max-w-full shadow-2xl shadow-black/60"
      />
      <div
        data-testid="collage-surface"
        className="absolute inset-0 cursor-grab touch-none active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {highlight && geometry ? (
          <div
            aria-hidden
            className="pointer-events-none absolute rounded-sm outline-2 outline-offset-2 outline-section-media outline-dashed"
            style={{
              left: `${(highlight.x / geometry.size.width) * 100}%`,
              top: `${(highlight.y / geometry.size.height) * 100}%`,
              width: `${(highlight.width / geometry.size.width) * 100}%`,
              height: `${(highlight.height / geometry.size.height) * 100}%`,
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

function selectionRect(
  geometry: CollageGeometry,
  scene: CollageScene,
  selection: Selection | null,
): Rect | null {
  if (selection?.kind === "cell") {
    return geometry.cells[selection.index] ?? null;
  }
  if (selection?.kind === "caption") {
    const index = scene.captions.findIndex((caption) => caption.id === selection.id);
    return geometry.captions[index] ?? null;
  }
  return null;
}
