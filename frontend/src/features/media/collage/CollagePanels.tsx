import { ArrowLeft, ArrowRight, ImageMinus, Plus, Trash2, X } from "lucide-react";

import { Button, IconButton } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

import { Segmented, Slider, Switch } from "../controls";
import {
  ASPECTS,
  clamp,
  LAYOUTS,
  MAX_ZOOM,
  type CollageAspect,
  type CollageLayout,
  type Framing,
} from "./layouts";
import {
  CAPTION_SIZE,
  CAPTION_STYLES,
  GAP_MAX,
  PALETTE,
  RADIUS_MAX,
  type Caption,
  type CollageScene,
  type Slot,
} from "./scene";

/** Фото подборки: номер и адрес миниатюры */
export interface CollagePhoto {
  readonly id: number;
  readonly name: string;
  readonly url: string;
}

const percent = (fraction: number) => `${fraction * 100}%`;

/** Наибольшая разрядка названия стиля на кнопке */
const BUTTON_TRACKING_MAX = 0.06;

/** Схема сетки: прямоугольники ячеек в маленькой рамке */
function LayoutIcon({ layout }: { readonly layout: CollageLayout }) {
  return (
    <span className="relative block size-10 rounded-sm bg-canvas">
      {layout.cells.map((cell, index) => (
        <span
          key={index}
          className="absolute rounded-[2px] bg-section-media/70"
          style={{
            left: `calc(${percent(cell.x)} + 1.5px)`,
            top: `calc(${percent(cell.y)} + 1.5px)`,
            width: `calc(${percent(cell.width)} - 3px)`,
            height: `calc(${percent(cell.height)} - 3px)`,
          }}
        />
      ))}
    </span>
  );
}

export function LayoutPanel({
  scene,
  onLayout,
  onAspect,
  onGap,
  onRadius,
  onBackground,
}: {
  readonly scene: CollageScene;
  readonly onLayout: (layoutId: string) => void;
  readonly onAspect: (aspect: CollageAspect) => void;
  readonly onGap: (gap: number) => void;
  readonly onRadius: (radius: number) => void;
  readonly onBackground: (color: string) => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      <div role="radiogroup" aria-label="Сетка" className="grid grid-cols-4 gap-2">
        {LAYOUTS.map((layout) => (
          <button
            key={layout.id}
            type="button"
            role="radio"
            aria-checked={scene.layoutId === layout.id}
            aria-label={layout.title}
            title={layout.title}
            onClick={() => onLayout(layout.id)}
            className={cn(
              "flex items-center justify-center rounded-lg border border-line p-1.5 transition-colors hover:bg-raised",
              scene.layoutId === layout.id && "border-section-media bg-raised",
            )}
          >
            <LayoutIcon layout={layout} />
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs text-muted">Формат</span>
        <Segmented
          label="Формат коллажа"
          value={scene.aspect}
          options={ASPECTS}
          onChange={onAspect}
          className="w-full"
        />
      </div>
      <Slider label="Рамка" value={scene.gap} min={0} max={GAP_MAX} onChange={onGap} />
      <Slider
        label="Скругление"
        value={scene.radius}
        min={0}
        max={RADIUS_MAX}
        onChange={onRadius}
      />
      <ColorPicker label="Фон" value={scene.background} onChange={onBackground} />
    </div>
  );
}

function ColorPicker({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (color: string) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col gap-1.5">
      <span className="text-xs text-muted">{label}</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {PALETTE.map((color) => (
          <button
            key={color}
            type="button"
            role="radio"
            aria-checked={value === color}
            aria-label={`${label}: ${color}`}
            onClick={() => onChange(color)}
            className={cn(
              "size-7 rounded-full border border-line shadow-inner",
              value === color && "ring-2 ring-section-media ring-offset-2 ring-offset-panel",
            )}
            style={{ backgroundColor: color }}
          />
        ))}
        <input
          type="color"
          aria-label={`${label}: свой цвет`}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="size-7 cursor-pointer rounded-full border border-line bg-transparent"
        />
      </div>
    </div>
  );
}

export function PhotosPanel({
  photos,
  slots,
  selectedCell,
  onPick,
  onRemovePhoto,
  onFraming,
  onClearCell,
  onMoveCell,
}: {
  readonly photos: ReadonlyArray<CollagePhoto>;
  readonly slots: ReadonlyArray<Slot>;
  readonly selectedCell: number | null;
  /** Поставить фото в выбранную ячейку или в первую пустую */
  readonly onPick: (photo: number) => void;
  readonly onRemovePhoto: (photo: number) => void;
  readonly onFraming: (framing: Framing) => void;
  readonly onClearCell: () => void;
  readonly onMoveCell: (direction: -1 | 1) => void;
}) {
  const used = new Set(slots.map((slot) => slot.photo));
  const slot = selectedCell === null ? undefined : slots[selectedCell];
  return (
    <div className="flex flex-col gap-5">
      <p className="text-xs text-muted">
        {selectedCell === null
          ? "Нажми на ячейку коллажа, затем на фото — оно встанет в неё. Фото в ячейке двигается мышью."
          : `Ячейка ${selectedCell + 1}: нажми на фото, чтобы поставить его сюда.`}
      </p>
      <ul aria-label="Подборка фото" className="grid grid-cols-3 gap-2">
        {photos.map((photo, index) => (
          <li key={photo.id} className="group relative">
            <button
              type="button"
              aria-label={`Фото ${index + 1}: ${photo.name}`}
              onClick={() => onPick(photo.id)}
              className={cn(
                "block aspect-square w-full overflow-hidden rounded-md border border-line",
                slot?.photo === photo.id && "ring-2 ring-section-media",
              )}
            >
              <img src={photo.url} alt="" className="size-full object-cover" />
            </button>
            {used.has(photo.id) ? (
              <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-black/60 px-1 text-[10px] text-white">
                в коллаже
              </span>
            ) : null}
            <IconButton
              label={`Убрать из подборки: ${photo.name}`}
              onClick={() => onRemovePhoto(photo.id)}
              className="absolute top-1 right-1 size-6 bg-black/60 text-white opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
            >
              <X className="size-3" />
            </IconButton>
          </li>
        ))}
      </ul>
      {slot && slot.photo !== null && selectedCell !== null ? (
        <div className="flex flex-col gap-3 rounded-lg border border-line p-3">
          <span className="text-xs font-medium">Ячейка {selectedCell + 1}</span>
          <Slider
            label="Увеличение"
            value={Math.round(slot.framing.zoom * 100)}
            min={100}
            max={MAX_ZOOM * 100}
            resetTo={100}
            format={(value) => `${value}%`}
            onChange={(value) =>
              onFraming({ ...slot.framing, zoom: clamp(value / 100, 1, MAX_ZOOM) })
            }
          />
          <div className="flex flex-wrap gap-1">
            <IconButton
              label="Поменять с предыдущей ячейкой"
              onClick={() => onMoveCell(-1)}
              disabled={selectedCell === 0}
            >
              <ArrowLeft className="size-4" />
            </IconButton>
            <IconButton
              label="Поменять со следующей ячейкой"
              onClick={() => onMoveCell(1)}
              disabled={selectedCell === slots.length - 1}
            >
              <ArrowRight className="size-4" />
            </IconButton>
            <Button variant="ghost" onClick={onClearCell} className="ml-auto">
              <ImageMinus className="size-4" />
              Освободить
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function CaptionsPanel({
  captions,
  selected,
  onAdd,
  onSelect,
  onChange,
  onRemove,
}: {
  readonly captions: ReadonlyArray<Caption>;
  readonly selected: Caption | undefined;
  readonly onAdd: () => void;
  readonly onSelect: (id: number) => void;
  /** key склеивает серию правок одного поля в один шаг отмены */
  readonly onChange: (changes: Partial<Caption>, key?: string) => void;
  readonly onRemove: (id: number) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Button onClick={onAdd}>
        <Plus className="size-4" />
        Добавить подпись
      </Button>
      {captions.length > 1 ? (
        <div role="radiogroup" aria-label="Подписи" className="flex flex-wrap gap-1">
          {captions.map((caption) => (
            <button
              key={caption.id}
              type="button"
              role="radio"
              aria-checked={selected?.id === caption.id}
              onClick={() => onSelect(caption.id)}
              className={cn(
                "max-w-full truncate rounded-md border border-line px-2 py-1 text-xs",
                selected?.id === caption.id && "border-section-media bg-raised",
              )}
            >
              {caption.text.trim() || "Пустая"}
            </button>
          ))}
        </div>
      ) : null}
      {selected ? (
        <CaptionEditor
          caption={selected}
          onChange={onChange}
          onRemove={() => onRemove(selected.id)}
        />
      ) : (
        <p className="text-xs text-muted">
          Подпись ложится поверх коллажа. Её можно перетащить мышью в любое место.
        </p>
      )}
    </div>
  );
}

function CaptionEditor({
  caption,
  onChange,
  onRemove,
}: {
  readonly caption: Caption;
  readonly onChange: (changes: Partial<Caption>, key?: string) => void;
  readonly onRemove: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <textarea
        aria-label="Текст подписи"
        value={caption.text}
        rows={2}
        onChange={(event) => onChange({ text: event.target.value }, `text-${caption.id}`)}
        className="field-sizing-content min-h-16 w-full resize-none rounded-lg border border-line bg-canvas px-3 py-2 text-sm outline-none focus:border-accent"
      />
      <div role="radiogroup" aria-label="Стиль подписи" className="grid grid-cols-2 gap-1.5">
        {CAPTION_STYLES.map((style) => (
          <button
            key={style.id}
            type="button"
            role="radio"
            aria-checked={caption.styleId === style.id}
            onClick={() => onChange({ styleId: style.id })}
            className={cn(
              "truncate rounded-md border border-line px-2 py-1.5 text-sm transition-colors hover:bg-raised",
              caption.styleId === style.id && "border-section-media bg-raised",
            )}
            style={{
              fontFamily: style.family,
              fontWeight: style.weight,
              fontStyle: style.italic ? "italic" : "normal",
              textTransform: style.uppercase ? "uppercase" : "none",
              // На кнопке разрядка скромнее, чтобы название влезло целиком
              letterSpacing: `${Math.min(style.tracking, BUTTON_TRACKING_MAX)}em`,
            }}
          >
            {style.title}
          </button>
        ))}
      </div>
      <Slider
        label="Размер"
        value={caption.size}
        min={CAPTION_SIZE.min}
        max={CAPTION_SIZE.max}
        resetTo={CAPTION_SIZE.initial}
        onChange={(size) => onChange({ size }, `size-${caption.id}`)}
      />
      <ColorPicker
        label="Цвет текста"
        value={caption.color}
        onChange={(color) => onChange({ color }, `color-${caption.id}`)}
      />
      <Switch
        label="Подложка"
        hint="Полупрозрачная плашка под текстом"
        checked={caption.plate}
        onChange={(plate) => onChange({ plate })}
      />
      <Switch
        label="Тень"
        hint="Текст читается на пёстром фото"
        checked={caption.shadow}
        onChange={(shadow) => onChange({ shadow })}
      />
      <Button variant="ghost" onClick={onRemove}>
        <Trash2 className="size-4" />
        Удалить подпись
      </Button>
    </div>
  );
}
