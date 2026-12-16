import { createCanvas, type Picture } from "../images";
import { clamp, type Point, type Rect, type Size } from "../region";

export type Rotation = 0 | 90 | 180 | 270;

/** Кадрирование фото; рамка обрезки в долях повёрнутого кадра (0–1) */
export interface Geometry {
  readonly rotation: Rotation;
  readonly flipH: boolean;
  readonly flipV: boolean;
  /** Выравнивание горизонта в градусах */
  readonly straighten: number;
  readonly crop: Rect | null;
  readonly aspect: AspectId;
}

export const ASPECTS = [
  { id: "free", label: "Свободно", ratio: null },
  { id: "original", label: "Исходный", ratio: null },
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "4:5", label: "4:5", ratio: 4 / 5 },
  { id: "3:2", label: "3:2", ratio: 3 / 2 },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
  { id: "9:16", label: "9:16", ratio: 9 / 16 },
] as const;

export type AspectId = (typeof ASPECTS)[number]["id"];

export const NEUTRAL_GEOMETRY: Geometry = {
  rotation: 0,
  flipH: false,
  flipV: false,
  straighten: 0,
  crop: null,
  aspect: "free",
};

export const STRAIGHTEN_LIMIT = 45;
const FULL_FRAME: Rect = { x: 0, y: 0, width: 1, height: 1 };
const MIN_CROP = 0.05;

export function isNeutralGeometry(geometry: Geometry): boolean {
  return (
    geometry.rotation === 0 &&
    !geometry.flipH &&
    !geometry.flipV &&
    geometry.straighten === 0 &&
    geometry.crop === null
  );
}

const CLOCKWISE = { 0: 90, 90: 180, 180: 270, 270: 0 } as const satisfies Record<
  Rotation,
  Rotation
>;
const COUNTERCLOCKWISE = { 0: 270, 90: 0, 180: 90, 270: 180 } as const satisfies Record<
  Rotation,
  Rotation
>;

/** Повернуть на 90° по часовой стрелке (1) или против неё (−1) */
export function rotate(rotation: Rotation, direction: 1 | -1): Rotation {
  return direction === 1 ? CLOCKWISE[rotation] : COUNTERCLOCKWISE[rotation];
}

/** Размер кадра после поворота на кратный 90° угол */
export function orientedSize(size: Size, rotation: Rotation): Size {
  // Новый объект, а не сам size: у холста и картинки ширина — свойство прототипа и не копируется
  return rotation % 180 === 0
    ? { width: size.width, height: size.height }
    : { width: size.height, height: size.width };
}

/**
 * Во сколько раз увеличить повёрнутую на угол картинку, чтобы она закрыла кадр
 * без пустых углов
 */
export function straightenScale(size: Size, degrees: number): number {
  const angle = Math.abs((degrees * Math.PI) / 180);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return Math.max(
    (size.width * cos + size.height * sin) / size.width,
    (size.width * sin + size.height * cos) / size.height,
  );
}

/** Соотношение сторон рамки в пикселях или null для свободной рамки */
export function aspectRatio(aspect: AspectId, frame: Size): number | null {
  if (aspect === "original") {
    return frame.width / frame.height;
  }
  return ASPECTS.find((option) => option.id === aspect)?.ratio ?? null;
}

/** Наибольшая рамка заданного соотношения по центру кадра, в долях */
export function centeredCrop(ratio: number | null, frame: Size): Rect {
  if (ratio === null) {
    return FULL_FRAME;
  }
  const frameRatio = frame.width / frame.height;
  const width = ratio > frameRatio ? 1 : ratio / frameRatio;
  const height = ratio > frameRatio ? frameRatio / ratio : 1;
  return { x: (1 - width) / 2, y: (1 - height) / 2, width, height };
}

/** Сдвинуть рамку, не выпуская за кадр */
export function moveCrop(crop: Rect, dx: number, dy: number): Rect {
  return {
    ...crop,
    x: clamp(crop.x + dx, 0, 1 - crop.width),
    y: clamp(crop.y + dy, 0, 1 - crop.height),
  };
}

export type Corner = "nw" | "ne" | "sw" | "se";

/** Тянуть рамку за угол; противоположный угол остаётся на месте */
export function resizeCrop(
  crop: Rect,
  corner: Corner,
  point: Point,
  ratio: number | null,
  frame: Size,
): Rect {
  const anchor = {
    x: corner.includes("w") ? crop.x + crop.width : crop.x,
    y: corner.includes("n") ? crop.y + crop.height : crop.y,
  };
  const target = { x: clamp(point.x, 0, 1), y: clamp(point.y, 0, 1) };
  let width = Math.max(MIN_CROP, Math.abs(target.x - anchor.x));
  let height = Math.max(MIN_CROP, Math.abs(target.y - anchor.y));
  if (ratio !== null) {
    // Соотношение в долях кадра учитывает, что кадр сам не квадратный
    const normalized = ratio / (frame.width / frame.height);
    if (width / height > normalized) {
      width = height * normalized;
    } else {
      height = width / normalized;
    }
  }
  const x = corner.includes("w") ? anchor.x - width : anchor.x;
  const y = corner.includes("n") ? anchor.y - height : anchor.y;
  const fitted = { x: clamp(x, 0, 1 - width), y: clamp(y, 0, 1 - height) };
  return { ...fitted, width: Math.min(width, 1), height: Math.min(height, 1) };
}

export function denormalize(rect: Rect, frame: Size): Rect {
  const x = Math.round(rect.x * frame.width);
  const y = Math.round(rect.y * frame.height);
  return {
    x,
    y,
    width: Math.max(1, Math.round(rect.width * frame.width)),
    height: Math.max(1, Math.round(rect.height * frame.height)),
  };
}

/**
 * Применить поворот, отражение, выравнивание и (по желанию) обрезку. Слишком большой
 * кадр уменьшается до maxSide: видеокарта не примет текстуру больше своего предела
 */
export function applyGeometry(
  picture: Picture,
  geometry: Geometry,
  options: { readonly crop: boolean; readonly maxSide: number },
): HTMLCanvasElement {
  const oriented = orientedSize(picture, geometry.rotation);
  const area =
    options.crop && geometry.crop
      ? denormalize(geometry.crop, oriented)
      : { x: 0, y: 0, ...oriented };
  const scale = Math.min(1, options.maxSide / Math.max(area.width, area.height));
  const { canvas, context } = createCanvas({
    width: area.width * scale,
    height: area.height * scale,
  });
  context.imageSmoothingQuality = "high";
  context.scale(scale, scale);
  context.translate(oriented.width / 2 - area.x, oriented.height / 2 - area.y);
  context.scale(geometry.flipH ? -1 : 1, geometry.flipV ? -1 : 1);
  context.rotate(((geometry.rotation + geometry.straighten) * Math.PI) / 180);
  const zoom = straightenScale(oriented, geometry.straighten);
  context.scale(zoom, zoom);
  context.drawImage(picture, -picture.width / 2, -picture.height / 2);
  return canvas;
}
