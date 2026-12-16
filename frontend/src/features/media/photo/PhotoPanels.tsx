import { FlipHorizontal2, FlipVertical2, RotateCcw, RotateCw } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

import { Segmented, Slider } from "../controls";
import {
  ORIGINAL_PRESET_ID,
  PRESETS,
  SLIDER_GROUPS,
  TONE_HUES,
  type AdjustmentKey,
  type Adjustments,
} from "./adjustments";
import { EXPORT_FORMATS, type ExportFormat } from "./exportFormats";
import { ASPECTS, STRAIGHTEN_LIMIT, type AspectId, type Geometry } from "./geometry";

interface FiltersPanelProps {
  readonly presetId: string;
  readonly strength: number;
  readonly thumbnails: ReadonlyMap<string, string>;
  readonly onPreset: (id: string) => void;
  readonly onStrength: (value: number) => void;
}

/** Фильтры миниатюрами; у выбранного — ползунок силы */
export function FiltersPanel({
  presetId,
  strength,
  thumbnails,
  onPreset,
  onStrength,
}: FiltersPanelProps) {
  return (
    <div className="flex flex-col gap-4">
      <div role="radiogroup" aria-label="Фильтры" className="grid grid-cols-3 gap-2">
        {PRESETS.map((preset) => {
          const active = preset.id === presetId;
          const thumbnail = thumbnails.get(preset.id);
          return (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={preset.name}
              onClick={() => onPreset(preset.id)}
              className="group flex flex-col gap-1 text-left focus-visible:outline-none"
            >
              <span
                className={cn(
                  "relative block aspect-square overflow-hidden rounded-md bg-raised ring-offset-2 ring-offset-panel transition",
                  active ? "ring-2 ring-white" : "group-hover:ring-1 group-hover:ring-white/40",
                  "group-focus-visible:ring-2 group-focus-visible:ring-accent",
                )}
              >
                {thumbnail ? (
                  <img src={thumbnail} alt="" className="size-full object-cover" />
                ) : null}
                <span className="absolute bottom-1 left-1 rounded bg-black/55 px-1 font-mono text-[10px] text-white">
                  {preset.code}
                </span>
              </span>
              <span className={cn("truncate text-[11px]", active ? "text-ink" : "text-muted")}>
                {preset.name}
              </span>
            </button>
          );
        })}
      </div>
      {presetId !== ORIGINAL_PRESET_ID ? (
        <Slider
          label="Сила фильтра"
          value={strength}
          min={0}
          max={100}
          resetTo={100}
          onChange={onStrength}
          format={(value) => `${value}%`}
        />
      ) : null}
    </div>
  );
}

interface AdjustPanelProps {
  readonly values: Adjustments;
  readonly onChange: (key: AdjustmentKey, value: number) => void;
}

/** Ползунки света, цвета и эффектов и тонирование теней и светов */
export function AdjustPanel({ values, onChange }: AdjustPanelProps) {
  return (
    <div className="flex flex-col gap-6">
      {SLIDER_GROUPS.map((group) => (
        <section key={group.title} className="flex flex-col gap-3">
          <h3 className="text-[11px] font-semibold tracking-wider text-faint uppercase">
            {group.title}
          </h3>
          {group.sliders.map((slider) => (
            <Slider
              key={slider.key}
              label={slider.label}
              value={values[slider.key]}
              min={slider.min}
              max={slider.max}
              onChange={(value) => onChange(slider.key, value)}
            />
          ))}
        </section>
      ))}
      <section className="flex flex-col gap-3">
        <h3 className="text-[11px] font-semibold tracking-wider text-faint uppercase">
          Тонирование
        </h3>
        <ToneControl
          label="Тени"
          hue={values.shadowHue}
          amount={values.shadowTone}
          onHue={(hue) => onChange("shadowHue", hue)}
          onAmount={(value) => onChange("shadowTone", value)}
        />
        <ToneControl
          label="Светлые"
          hue={values.highlightHue}
          amount={values.highlightTone}
          onHue={(hue) => onChange("highlightHue", hue)}
          onAmount={(value) => onChange("highlightTone", value)}
        />
      </section>
    </div>
  );
}

interface ToneControlProps {
  readonly label: string;
  readonly hue: number;
  readonly amount: number;
  readonly onHue: (hue: number) => void;
  readonly onAmount: (amount: number) => void;
}

function ToneControl({ label, hue, amount, onHue, onAmount }: ToneControlProps) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line bg-canvas/50 p-2.5">
      <div
        role="radiogroup"
        aria-label={`Оттенок: ${label.toLowerCase()}`}
        className="flex justify-between"
      >
        {TONE_HUES.map((tone) => (
          <button
            key={tone.hue}
            type="button"
            role="radio"
            aria-checked={hue === tone.hue}
            aria-label={tone.label}
            title={tone.label}
            onClick={() => {
              onHue(tone.hue);
              if (!amount) {
                onAmount(30);
              }
            }}
            className={cn(
              "size-5 rounded-full transition-transform hover:scale-110",
              hue === tone.hue && amount > 0 && "ring-2 ring-white ring-offset-2 ring-offset-panel",
            )}
            style={{ backgroundColor: `hsl(${tone.hue} 70% 55%)` }}
          />
        ))}
      </div>
      <Slider label={label} value={amount} min={0} max={100} onChange={onAmount} />
    </div>
  );
}

interface FramePanelProps {
  readonly geometry: Geometry;
  readonly onAspect: (aspect: AspectId) => void;
  readonly onRotate: (direction: 1 | -1) => void;
  readonly onFlip: (axis: "flipH" | "flipV") => void;
  readonly onStraighten: (degrees: number) => void;
  readonly onReset: () => void;
}

/** Обрезка с соотношением сторон, повороты, отражения и выравнивание горизонта */
export function FramePanel({
  geometry,
  onAspect,
  onRotate,
  onFlip,
  onStraighten,
  onReset,
}: FramePanelProps) {
  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-2">
        <h3 className="text-[11px] font-semibold tracking-wider text-faint uppercase">
          Соотношение сторон
        </h3>
        <div role="radiogroup" aria-label="Соотношение сторон" className="grid grid-cols-4 gap-1.5">
          {ASPECTS.map((aspect) => (
            <button
              key={aspect.id}
              type="button"
              role="radio"
              aria-checked={geometry.aspect === aspect.id}
              onClick={() => onAspect(aspect.id)}
              className={cn(
                "h-8 rounded-md border border-line text-xs",
                geometry.aspect === aspect.id
                  ? "border-accent bg-accent/15 text-ink"
                  : "text-muted hover:bg-raised",
              )}
            >
              {aspect.label}
            </button>
          ))}
        </div>
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="text-[11px] font-semibold tracking-wider text-faint uppercase">Поворот</h3>
        <div className="grid grid-cols-4 gap-1.5">
          <Button
            aria-label="Повернуть влево"
            title="Повернуть влево"
            onClick={() => onRotate(-1)}
            className="justify-center px-0"
          >
            <RotateCcw className="size-4" />
          </Button>
          <Button
            aria-label="Повернуть вправо"
            title="Повернуть вправо"
            onClick={() => onRotate(1)}
            className="justify-center px-0"
          >
            <RotateCw className="size-4" />
          </Button>
          <Button
            aria-label="Отразить по горизонтали"
            title="Отразить по горизонтали"
            aria-pressed={geometry.flipH}
            onClick={() => onFlip("flipH")}
            className={cn("justify-center px-0", geometry.flipH && "border-accent")}
          >
            <FlipHorizontal2 className="size-4" />
          </Button>
          <Button
            aria-label="Отразить по вертикали"
            title="Отразить по вертикали"
            aria-pressed={geometry.flipV}
            onClick={() => onFlip("flipV")}
            className={cn("justify-center px-0", geometry.flipV && "border-accent")}
          >
            <FlipVertical2 className="size-4" />
          </Button>
        </div>
        <Slider
          label="Выравнивание"
          value={geometry.straighten}
          min={-STRAIGHTEN_LIMIT}
          max={STRAIGHTEN_LIMIT}
          step={0.5}
          onChange={onStraighten}
          format={(value) => `${value > 0 ? "+" : ""}${value}°`}
        />
      </section>
      <Button variant="ghost" onClick={onReset} className="self-start">
        Сбросить кадрирование
      </Button>
      <p className="text-xs text-faint">
        Рамку тяни за углы и двигай за середину. Обрезка применится, когда уйдёшь с вкладки.
      </p>
    </div>
  );
}

export function FormatPicker({
  value,
  onChange,
}: {
  readonly value: ExportFormat;
  readonly onChange: (value: ExportFormat) => void;
}) {
  return <Segmented label="Формат" value={value} options={EXPORT_FORMATS} onChange={onChange} />;
}
