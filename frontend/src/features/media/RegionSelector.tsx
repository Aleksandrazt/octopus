import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { optional } from "@/lib/promises";

import type { Picture } from "./images";
import { useElementWidth } from "./useElementWidth";
import { clampRect, isUsableRect, rectFromPoints, type Point, type Rect } from "./region";

interface RegionSelectorProps {
  readonly picture: Picture;
  /** Что сделают с областью: подсказка внизу экрана */
  readonly purpose: string;
  /** Выбранная область в пикселях картинки; null — вся картинка */
  readonly onSelect: (region: Rect | null) => void;
  readonly onCancel: () => void;
}

/**
 * Выделение области поверх застывшего кадра экрана, как в Greenshot: протянуть рамку
 * мышью. Enter или двойной щелчок берут весь кадр, Esc отменяет
 */
export function RegionSelector({ picture, purpose, onSelect, onCancel }: RegionSelectorProps) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [start, setStart] = useState<Point | null>(null);
  const [region, setRegion] = useState<Rect | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);
  const displayWidth = useElementWidth(canvas);

  useLayoutEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext("2d");
    if (!element || !ctx) {
      return;
    }
    element.width = picture.width;
    element.height = picture.height;
    ctx.drawImage(picture, 0, 0);
  }, [picture]);

  useEffect(() => {
    // Кадр на весь экран выглядит как настоящий экран; без разрешения браузера просто во вкладке
    const enter = root.current?.requestFullscreen?.();
    if (enter) {
      void optional(enter);
    }
    return () => {
      if (document.fullscreenElement) {
        const exit = document.exitFullscreen?.();
        if (exit) {
          void optional(exit);
        }
      }
    };
  }, []);

  // Клавиши слушаем с той же отрисовки, что показала кадр: иначе Enter или Esc, нажатые
  // сразу после появления выделения, теряются до запуска обычного эффекта
  useLayoutEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      } else if (event.key === "Enter") {
        event.preventDefault();
        onSelect(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel, onSelect]);

  const scale = () => {
    const rect = canvas.current?.getBoundingClientRect();
    return rect?.width ? { rect, factor: picture.width / rect.width } : null;
  };

  const toPicture = (event: ReactPointerEvent): Point => {
    const view = scale();
    if (!view) {
      return { x: 0, y: 0 };
    }
    return {
      x: (event.clientX - view.rect.left) * view.factor,
      y: (event.clientY - view.rect.top) * view.factor,
    };
  };

  const bounds = { width: picture.width, height: picture.height };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const point = toPicture(event);
    setStart(point);
    setRegion({ ...point, width: 0, height: 0 });
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const point = toPicture(event);
    setCursor(point);
    if (start) {
      setRegion(clampRect(rectFromPoints(start, point), bounds));
    }
  };

  const onPointerUp = () => {
    setStart(null);
    if (region && isUsableRect(region)) {
      onSelect({
        x: Math.round(region.x),
        y: Math.round(region.y),
        width: Math.round(region.width),
        height: Math.round(region.height),
      });
    } else {
      setRegion(null);
    }
  };

  const factor = displayWidth ? picture.width / displayWidth : 1;
  const css = (value: number) => value / factor;

  return (
    <div
      ref={root}
      role="dialog"
      aria-label="Выбор области"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black select-none"
    >
      <div className="relative">
        <canvas
          ref={canvas}
          aria-label="Застывший кадр экрана"
          className="block max-h-screen max-w-[100vw] cursor-crosshair touch-none"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          // У pointerdown в Chrome detail всегда 0, поэтому двойной щелчок ловим отдельно
          onDoubleClick={() => onSelect(null)}
          onPointerLeave={() => setCursor(null)}
        />
        {region ? (
          <div
            data-testid="region-frame"
            className="pointer-events-none absolute border border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]"
            style={{
              left: css(region.x),
              top: css(region.y),
              width: css(region.width),
              height: css(region.height),
            }}
          >
            <span className="absolute -top-6 left-0 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[11px] whitespace-nowrap text-white">
              {Math.round(region.width)} × {Math.round(region.height)}
            </span>
          </div>
        ) : (
          <div className="pointer-events-none absolute inset-0 bg-black/35" />
        )}
        {cursor && !start ? (
          <>
            <div
              className="pointer-events-none absolute inset-y-0 w-px bg-white/50"
              style={{ left: css(cursor.x) }}
            />
            <div
              className="pointer-events-none absolute inset-x-0 h-px bg-white/50"
              style={{ top: css(cursor.y) }}
            />
          </>
        ) : null}
      </div>
      <p className="pointer-events-none absolute bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-black/80 px-4 py-2 text-sm text-white shadow-xl">
        Протяни рамку — {purpose}. Enter или двойной щелчок — весь кадр, Esc — отмена
      </p>
    </div>
  );
}
