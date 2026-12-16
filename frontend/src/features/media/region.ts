/** Точка в координатах картинки */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Прямоугольник в координатах картинки */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Меньше этого выделение считается случайным щелчком, а не областью */
export const MIN_REGION_SIZE = 8;

/** Прямоугольник по двум углам в любом порядке */
export function rectFromPoints(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Обрезать прямоугольник по границам картинки */
export function clampRect(rect: Rect, bounds: Size): Rect {
  const x = clamp(rect.x, 0, bounds.width);
  const y = clamp(rect.y, 0, bounds.height);
  return {
    x,
    y,
    width: clamp(rect.x + rect.width, 0, bounds.width) - x,
    height: clamp(rect.y + rect.height, 0, bounds.height) - y,
  };
}

/** Перевести прямоугольник в другой масштаб с округлением до целых пикселей */
export function scaleRect(rect: Rect, factor: number): Rect {
  const x = Math.round(rect.x * factor);
  const y = Math.round(rect.y * factor);
  return {
    x,
    y,
    width: Math.round((rect.x + rect.width) * factor) - x,
    height: Math.round((rect.y + rect.height) * factor) - y,
  };
}

/** Чётные координаты и размеры: видеокодеки работают с блоками 2×2 */
export function evenRect(rect: Rect): Rect {
  const even = (value: number) => Math.floor(value / 2) * 2;
  return {
    x: even(rect.x),
    y: even(rect.y),
    width: Math.max(2, even(rect.width)),
    height: Math.max(2, even(rect.height)),
  };
}

export function isUsableRect(rect: Rect, min = MIN_REGION_SIZE): boolean {
  return rect.width >= min && rect.height >= min;
}

export function containsPoint(rect: Rect, point: Point): boolean {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

/** Масштаб, при котором картинка целиком помещается в рамку и не увеличивается */
export function fitScale(content: Size, frame: Size): number {
  if (!content.width || !content.height) {
    return 1;
  }
  return Math.min(1, frame.width / content.width, frame.height / content.height);
}
