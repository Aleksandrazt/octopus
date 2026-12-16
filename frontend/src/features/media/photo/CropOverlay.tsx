import {
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { cn } from "@/lib/cn";

import type { Point, Rect, Size } from "../region";
import { moveCrop, resizeCrop, type Corner } from "./geometry";

interface CropOverlayProps {
  /** Рамка в долях кадра */
  readonly crop: Rect;
  /** Соотношение сторон в пикселях или null для свободной рамки */
  readonly ratio: number | null;
  /** Размер кадра в пикселях: нужен, чтобы держать соотношение */
  readonly frame: Size;
  readonly onChange: (crop: Rect) => void;
}

type Drag =
  | { readonly kind: "move"; readonly start: Point; readonly original: Rect }
  | { readonly kind: "corner"; readonly corner: Corner };

const CORNERS: ReadonlyArray<{
  readonly corner: Corner;
  readonly className: string;
  readonly label: string;
}> = [
  { corner: "nw", className: "-top-1.5 -left-1.5 cursor-nwse-resize", label: "Левый верхний угол" },
  {
    corner: "ne",
    className: "-top-1.5 -right-1.5 cursor-nesw-resize",
    label: "Правый верхний угол",
  },
  {
    corner: "sw",
    className: "-bottom-1.5 -left-1.5 cursor-nesw-resize",
    label: "Левый нижний угол",
  },
  {
    corner: "se",
    className: "-right-1.5 -bottom-1.5 cursor-nwse-resize",
    label: "Правый нижний угол",
  },
];

const percent = (value: number) => `${value * 100}%`;

/** Направления стрелок клавиатуры */
const ARROWS: Readonly<Record<string, Point>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};
/** Шаг стрелки в долях кадра; с Shift в пять раз крупнее */
const KEY_STEP = 0.01;
const KEY_STEP_LARGE = 0.05;

function cornerPoint(crop: Rect, corner: Corner): Point {
  return {
    x: corner.includes("w") ? crop.x : crop.x + crop.width,
    y: corner.includes("n") ? crop.y : crop.y + crop.height,
  };
}

/** Рамка обрезки поверх фото: тянуть за углы, двигать за середину, сетка третей */
export function CropOverlay({ crop, ratio, frame, onChange }: CropOverlayProps) {
  const root = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);

  const toFraction = (event: ReactPointerEvent): Point => {
    const rect = root.current?.getBoundingClientRect();
    if (!rect?.width || !rect.height) {
      return { x: 0, y: 0 };
    }
    return {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
    };
  };

  const begin = (event: ReactPointerEvent<HTMLElement>, next: Drag) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDrag(next);
  };

  /** Сдвиг рамки или угла стрелками: рамкой можно управлять без мыши */
  const nudge = (event: ReactKeyboardEvent, apply: (dx: number, dy: number) => Rect) => {
    const direction = ARROWS[event.key];
    if (!direction) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
    onChange(apply(direction.x * step, direction.y * step));
  };

  const onPointerMove = (event: ReactPointerEvent) => {
    if (!drag) {
      return;
    }
    const point = toFraction(event);
    onChange(
      drag.kind === "move"
        ? moveCrop(drag.original, point.x - drag.start.x, point.y - drag.start.y)
        : resizeCrop(crop, drag.corner, point, ratio, frame),
    );
  };

  return (
    <div
      ref={root}
      data-testid="crop-overlay"
      className="absolute inset-0 touch-none"
      onPointerMove={onPointerMove}
      onPointerUp={() => setDrag(null)}
      onPointerCancel={() => setDrag(null)}
    >
      <div
        role="group"
        aria-label="Рамка обрезки: стрелки двигают её"
        tabIndex={0}
        onKeyDown={(event) => nudge(event, (dx, dy) => moveCrop(crop, dx, dy))}
        className={cn(
          "absolute cursor-move border border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.6)]",
          "focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
          drag && "border-white/90",
        )}
        style={{
          left: percent(crop.x),
          top: percent(crop.y),
          width: percent(crop.width),
          height: percent(crop.height),
        }}
        onPointerDown={(event) =>
          begin(event, { kind: "move", start: toFraction(event), original: crop })
        }
      >
        <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
          {Array.from({ length: 9 }, (_, index) => (
            <span key={index} className="border-[0.5px] border-white/25" />
          ))}
        </div>
        {CORNERS.map(({ corner, className, label }) => (
          <span
            key={corner}
            role="button"
            aria-label={`${label}: стрелки меняют размер`}
            tabIndex={0}
            className={cn(
              "absolute size-3.5 rounded-sm border-2 border-canvas bg-white",
              "focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
              className,
            )}
            onPointerDown={(event) => begin(event, { kind: "corner", corner })}
            onKeyDown={(event) =>
              nudge(event, (dx, dy) => {
                const point = cornerPoint(crop, corner);
                return resizeCrop(crop, corner, { x: point.x + dx, y: point.y + dy }, ratio, frame);
              })
            }
          />
        ))}
      </div>
    </div>
  );
}
