import type { Rect, Size } from "../region";

/** Ячейка сетки в долях холста: 0 — левый или верхний край, 1 — правый или нижний */
export interface Cell {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CollageLayout {
  readonly id: string;
  readonly title: string;
  readonly cells: ReadonlyArray<Cell>;
}

/** Равномерная сетка: ячейки по строкам слева направо */
function grid(columns: number, rows: number): Cell[] {
  return Array.from({ length: columns * rows }, (_, index) => ({
    x: (index % columns) / columns,
    y: Math.floor(index / columns) / rows,
    width: 1 / columns,
    height: 1 / rows,
  }));
}

/** Одна крупная ячейка и ряд мелких под ней или справа от неё */
function featured(side: "top" | "left", share: number, small: number): Cell[] {
  const rest = 1 - share;
  const big: Cell =
    side === "top"
      ? { x: 0, y: 0, width: 1, height: share }
      : { x: 0, y: 0, width: share, height: 1 };
  const others = Array.from({ length: small }, (_, index): Cell =>
    side === "top"
      ? { x: index / small, y: share, width: 1 / small, height: rest }
      : { x: share, y: index / small, width: rest, height: 1 / small },
  );
  return [big, ...others];
}

const SINGLE: CollageLayout = { id: "single", title: "Одно фото", cells: grid(1, 1) };

/** Стандартные сетки коллажей, как в Instagram: новая сетка — новая запись */
export const LAYOUTS: ReadonlyArray<CollageLayout> = [
  SINGLE,
  { id: "two-columns", title: "Два рядом", cells: grid(2, 1) },
  { id: "two-rows", title: "Два друг под другом", cells: grid(1, 2) },
  { id: "three-columns", title: "Три колонки", cells: grid(3, 1) },
  { id: "three-rows", title: "Три полосы", cells: grid(1, 3) },
  { id: "big-left", title: "Большое слева и два", cells: featured("left", 0.5, 2) },
  { id: "big-top", title: "Большое сверху и два", cells: featured("top", 0.5, 2) },
  { id: "grid-2x2", title: "Сетка 2 × 2", cells: grid(2, 2) },
  { id: "big-left-three", title: "Большое слева и три", cells: featured("left", 2 / 3, 3) },
  { id: "big-top-three", title: "Большое сверху и три", cells: featured("top", 2 / 3, 3) },
  { id: "grid-2x3", title: "Сетка 2 × 3", cells: grid(2, 3) },
  { id: "grid-3x3", title: "Сетка 3 × 3", cells: grid(3, 3) },
];

export const DEFAULT_LAYOUT_ID = "grid-2x2";

export function findLayout(id: string): CollageLayout {
  return LAYOUTS.find((layout) => layout.id === id) ?? SINGLE;
}

/** Ширина коллажа в макете; размеры отступов и подписей заданы в этих же пикселях */
export const BASE_WIDTH = 1080;

/** Форматы публикации: пост, портрет, сторис и широкий кадр */
export const ASPECTS = [
  { value: "1:1", label: "1:1", ratio: 1 },
  { value: "4:5", label: "4:5", ratio: 4 / 5 },
  { value: "3:4", label: "3:4", ratio: 3 / 4 },
  { value: "9:16", label: "9:16", ratio: 9 / 16 },
  { value: "16:9", label: "16:9", ratio: 16 / 9 },
] as const;

export type CollageAspect = (typeof ASPECTS)[number]["value"];

/** Размер коллажа в пикселях макета: ширина постоянная, высота по формату */
export function collageSize(aspect: CollageAspect): Size {
  const ratio = ASPECTS.find((option) => option.value === aspect)?.ratio ?? 1;
  return { width: BASE_WIDTH, height: Math.round(BASE_WIDTH / ratio) };
}

/**
 * Ячейка в пикселях. Отступ одинаков по краям коллажа и между фото:
 * у внутренней границы каждая ячейка отдаёт половину отступа
 */
export function cellRect(cell: Cell, size: Size, gap: number): Rect {
  const inner = { width: size.width - 2 * gap, height: size.height - 2 * gap };
  const half = gap / 2;
  const start = (fraction: number, length: number) =>
    gap + fraction * length + (fraction > EDGE ? half : 0);
  const end = (fraction: number, length: number) =>
    gap + fraction * length - (fraction < 1 - EDGE ? half : 0);
  const left = start(cell.x, inner.width);
  const top = start(cell.y, inner.height);
  const right = end(cell.x + cell.width, inner.width);
  const bottom = end(cell.y + cell.height, inner.height);
  return {
    x: left,
    y: top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
}

/** Доли вроде 2/3 складываются с погрешностью: край холста узнаём с запасом */
const EDGE = 1e-6;

/** Как фото лежит в ячейке: увеличение от 1 и сдвиг от -1 до 1 по каждой оси */
export interface Framing {
  readonly zoom: number;
  readonly offsetX: number;
  readonly offsetY: number;
}

export const CENTERED: Framing = { zoom: 1, offsetX: 0, offsetY: 0 };
export const MAX_ZOOM = 3;

/**
 * Где рисовать фото, чтобы оно закрыло ячейку целиком без искажений.
 * Сдвиг -1 прижимает фото левым или верхним краем, 1 — правым или нижним
 */
export function coverRect(picture: Size, cell: Rect, framing: Framing): Rect {
  const scale = Math.max(cell.width / picture.width, cell.height / picture.height) * framing.zoom;
  const width = picture.width * scale;
  const height = picture.height * scale;
  return {
    x: cell.x - ((width - cell.width) * (framing.offsetX + 1)) / 2,
    y: cell.y - ((height - cell.height) * (framing.offsetY + 1)) / 2,
    width,
    height,
  };
}

/** Сдвиг фото после перетаскивания на delta пикселей макета */
export function panFraming(picture: Size, cell: Rect, framing: Framing, delta: Size): Framing {
  const drawn = coverRect(picture, cell, framing);
  const shift = (current: number, moved: number, slack: number) =>
    slack > 0 ? clamp(current - (2 * moved) / slack, -1, 1) : current;
  return {
    ...framing,
    offsetX: shift(framing.offsetX, delta.width, drawn.width - cell.width),
    offsetY: shift(framing.offsetY, delta.height, drawn.height - cell.height),
  };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
