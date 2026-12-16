import type { PointerEvent as ReactPointerEvent, RefObject } from "react";

import type { Point } from "../region";

/**
 * Перевод координат курсора в пиксели картинки. Холст показан уменьшенным,
 * а origin — левый верхний угол видимой части картинки (рамки обрезки)
 */
export function pointerToImage(
  canvas: HTMLCanvasElement,
  event: Pick<ReactPointerEvent, "clientX" | "clientY">,
  origin: Point,
): Point {
  const rect = canvas.getBoundingClientRect();
  const scaleX = rect.width ? canvas.width / rect.width : 1;
  const scaleY = rect.height ? canvas.height / rect.height : 1;
  return {
    x: (event.clientX - rect.left) * scaleX + origin.x,
    y: (event.clientY - rect.top) * scaleY + origin.y,
  };
}

/** Сколько пикселей картинки приходится на пиксель экрана: от этого зависит допуск щелчка */
export function displayRatio(canvas: HTMLCanvasElement | null): number {
  const width = canvas?.getBoundingClientRect().width;
  return canvas && width ? canvas.width / width : 1;
}

export function useCanvasPoint(canvas: RefObject<HTMLCanvasElement | null>, origin: Point) {
  return (event: Pick<ReactPointerEvent, "clientX" | "clientY">): Point =>
    canvas.current ? pointerToImage(canvas.current, event, origin) : origin;
}
