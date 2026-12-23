import { Copy, Download, Eye, PenLine, Redo2, RotateCcw, Undo2, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button, IconButton } from "@/components/ui/Button";
import { InlineNotice } from "@/components/ui/Notice";
import { cn } from "@/lib/cn";
import { errorText } from "@/lib/errors";

import { Segmented } from "../controls";
import { useHistory } from "../history";
import type { Picture } from "../images";
import { copyImage, saveBlob, savedMessage } from "../output";
import {
  combine,
  findPreset,
  isNeutral,
  NEUTRAL,
  ORIGINAL_PRESET_ID,
  type AdjustmentKey,
  type Adjustments,
} from "./adjustments";
import { CropOverlay } from "./CropOverlay";
import { editedName, EXPORT_QUALITY, type ExportFormat } from "./exportFormats";
import {
  aspectRatio,
  centeredCrop,
  isNeutralGeometry,
  NEUTRAL_GEOMETRY,
  orientedSize,
  rotate,
  STRAIGHTEN_LIMIT,
  type Geometry,
} from "./geometry";
import { AdjustPanel, FiltersPanel, FormatPicker, FramePanel } from "./PhotoPanels";
import { exportPhoto } from "./renderer";
import { usePhotoRenderer, usePresetThumbnails } from "./usePhotoRenderer";
import { useEditorKeys } from "./useEditorKeys";

/** Всё, что меняет пользователь: отменяется и повторяется целиком */
interface PhotoEdit {
  readonly adjustments: Adjustments;
  readonly presetId: string;
  /** Сила фильтра в процентах */
  readonly strength: number;
  readonly geometry: Geometry;
}

const INITIAL_EDIT: PhotoEdit = {
  adjustments: NEUTRAL,
  presetId: ORIGINAL_PRESET_ID,
  strength: 100,
  geometry: NEUTRAL_GEOMETRY,
};

type PanelId = "filters" | "adjust" | "frame";

const PANELS = [
  { value: "filters", label: "Фильтры" },
  { value: "adjust", label: "Настройки" },
  { value: "frame", label: "Кадр" },
] as const satisfies ReadonlyArray<{ value: PanelId; label: string }>;

interface PhotoEditorProps {
  readonly picture: Picture;
  /** Имя исходного файла, от него строится имя результата */
  readonly fileName: string | null;
  readonly onClose: () => void;
  /** Открыть результат в редакторе пометок */
  readonly onAnnotate: (image: Blob) => void;
}

/**
 * Фоторедактор в духе мобильных: плёночные фильтры с силой, свет, цвет, тонирование,
 * зерно и виньетка, обрезка и поворот. Обработка идёт на видеокарте в полном разрешении
 */
export function PhotoEditor({ picture, fileName, onClose, onAnnotate }: PhotoEditorProps) {
  const history = useHistory<PhotoEdit>(INITIAL_EDIT);
  const edit = history.value;
  const [panel, setPanel] = useState<PanelId>("filters");
  const [comparing, setComparing] = useState(false);
  const [format, setFormat] = useState<ExportFormat>("image/jpeg");
  const cropMode = panel === "frame";
  const preset = findPreset(edit.presetId);
  const values = comparing ? NEUTRAL : combine(edit.adjustments, preset, edit.strength / 100);
  const { canvasRef, error } = usePhotoRenderer(picture, edit.geometry, cropMode, values);
  const thumbnails = usePresetThumbnails(picture, edit.geometry, edit.adjustments);
  const frame = orientedSize(picture, edit.geometry.rotation);
  const ratio = aspectRatio(edit.geometry.aspect, frame);
  const pristine =
    isNeutral(edit.adjustments) &&
    edit.presetId === ORIGINAL_PRESET_ID &&
    isNeutralGeometry(edit.geometry);

  const setGeometry = (change: Partial<Geometry>, key: string | null = null) =>
    history.push((current) => ({ ...current, geometry: { ...current.geometry, ...change } }), key);

  const setAdjustment = (key: AdjustmentKey, value: number) =>
    history.push(
      (current) => ({ ...current, adjustments: { ...current.adjustments, [key]: value } }),
      `adjust-${key}`,
    );

  const exportBlob = (type: ExportFormat) =>
    exportPhoto(
      picture,
      edit.geometry,
      combine(edit.adjustments, preset, edit.strength / 100),
      type,
      EXPORT_QUALITY,
    );

  const run = async (action: () => Promise<string>) => {
    try {
      toast.success(await action());
    } catch (failure) {
      toast.error(errorText(failure, "Не получилось"));
    }
  };

  const save = () =>
    run(async () => {
      const name = editedName(fileName, format, "Фото");
      return savedMessage(await saveBlob(await exportBlob(format), name), name);
    });

  const copy = () =>
    run(async () => {
      await copyImage(await exportBlob("image/png"));
      return "Фото скопировано в буфер";
    });

  const annotate = async () => {
    try {
      onAnnotate(await exportBlob("image/png"));
    } catch (failure) {
      toast.error(errorText(failure, "Не получилось"));
    }
  };

  useEditorKeys({ undo: history.undo, redo: history.redo, save, copy, compare: setComparing });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1 border-b border-line bg-sidebar px-3 py-2">
        <IconButton label="Отменить (Ctrl+Z)" onClick={history.undo} disabled={!history.canUndo}>
          <Undo2 className="size-4" />
        </IconButton>
        <IconButton label="Повторить (Ctrl+Y)" onClick={history.redo} disabled={!history.canRedo}>
          <Redo2 className="size-4" />
        </IconButton>
        <Button
          variant="ghost"
          aria-pressed={comparing}
          title="Держи, чтобы увидеть исходник (или клавиша \)"
          onPointerDown={() => setComparing(true)}
          onPointerUp={() => setComparing(false)}
          onPointerLeave={() => setComparing(false)}
          disabled={pristine}
        >
          <Eye className="size-4" />
          До / после
        </Button>
        <IconButton
          label="Сбросить всё"
          onClick={() => history.push(INITIAL_EDIT)}
          disabled={pristine}
        >
          <RotateCcw className="size-4" />
        </IconButton>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <IconButton label="Открыть в редакторе пометок" onClick={() => void annotate()}>
            <PenLine className="size-4" />
          </IconButton>
          <FormatPicker value={format} onChange={setFormat} />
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
          <IconButton label="Закрыть фото" onClick={onClose}>
            <X className="size-4" />
          </IconButton>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black/40 p-6">
          {error ? <InlineNotice className="max-w-sm">{error}</InlineNotice> : null}
          <div className={cn("relative max-h-full max-w-full", error && "hidden")}>
            <canvas
              ref={canvasRef}
              aria-label="Фото"
              className="block max-h-[calc(100vh-10rem)] max-w-full shadow-2xl shadow-black/60"
            />
            {cropMode ? (
              <CropOverlay
                crop={edit.geometry.crop ?? centeredCrop(ratio, frame)}
                ratio={ratio}
                frame={frame}
                onChange={(crop) => setGeometry({ crop }, "crop")}
              />
            ) : null}
            {comparing ? (
              <span className="absolute top-3 left-3 rounded-full bg-black/70 px-2.5 py-1 text-xs text-white">
                Исходник
              </span>
            ) : null}
          </div>
        </div>

        <aside className="flex max-h-[45vh] w-full shrink-0 flex-col border-t border-line bg-panel lg:max-h-none lg:w-80 lg:border-t-0 lg:border-l">
          <div className="p-3">
            <Segmented
              label="Панель"
              value={panel}
              options={PANELS}
              onChange={setPanel}
              className="w-full"
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
            {panel === "filters" ? (
              <FiltersPanel
                presetId={edit.presetId}
                strength={edit.strength}
                thumbnails={thumbnails}
                onPreset={(presetId) =>
                  history.push((current) => ({ ...current, presetId, strength: 100 }))
                }
                onStrength={(strength) =>
                  history.push((current) => ({ ...current, strength }), "strength")
                }
              />
            ) : null}
            {panel === "adjust" ? (
              <AdjustPanel values={edit.adjustments} onChange={setAdjustment} />
            ) : null}
            {panel === "frame" ? (
              <FramePanel
                geometry={edit.geometry}
                onAspect={(aspect) =>
                  setGeometry({ aspect, crop: centeredCrop(aspectRatio(aspect, frame), frame) })
                }
                onRotate={(direction) =>
                  setGeometry({ rotation: rotate(edit.geometry.rotation, direction), crop: null })
                }
                onFlip={(axis) => setGeometry({ [axis]: !edit.geometry[axis] })}
                onStraighten={(straighten) =>
                  setGeometry(
                    {
                      straighten: Math.max(
                        -STRAIGHTEN_LIMIT,
                        Math.min(STRAIGHTEN_LIMIT, straighten),
                      ),
                    },
                    "straighten",
                  )
                }
                onReset={() => setGeometry(NEUTRAL_GEOMETRY)}
              />
            ) : null}
          </div>
        </aside>
      </div>
    </div>
  );
}
