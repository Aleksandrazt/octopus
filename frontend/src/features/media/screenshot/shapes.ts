import { containsPoint, rectFromPoints, type Point, type Rect } from "../region";

/** Пометки, которые рисуются протягиванием от точки до точки */
export type SpanKind = "arrow" | "line" | "rect" | "ellipse" | "highlight" | "blur";
/** Пометки от руки */
export type StrokeKind = "pen" | "marker";

interface ShapeBase {
  readonly id: string;
  readonly color: string;
  /** Толщина линии в пикселях картинки */
  readonly width: number;
}

export interface SpanShape extends ShapeBase {
  readonly kind: SpanKind;
  readonly from: Point;
  readonly to: Point;
}

export interface StrokeShape extends ShapeBase {
  readonly kind: StrokeKind;
  readonly points: ReadonlyArray<Point>;
}

export interface TextShape extends ShapeBase {
  readonly kind: "text";
  readonly at: Point;
  readonly text: string;
}

export interface StepShape extends ShapeBase {
  readonly kind: "step";
  readonly at: Point;
  readonly number: number;
}

export type Shape = SpanShape | StrokeShape | TextShape | StepShape;
export type ShapeKind = Shape["kind"];

/** Документ редактора: пометки и рамка обрезки, всё в координатах исходной картинки */
export interface Annotated {
  readonly shapes: ReadonlyArray<Shape>;
  readonly crop: Rect | null;
}

export const EMPTY_DOCUMENT: Annotated = { shapes: [], crop: null };

export const SPAN_KINDS: ReadonlyArray<SpanKind> = [
  "arrow",
  "line",
  "rect",
  "ellipse",
  "highlight",
  "blur",
];

export function isSpanKind(kind: string): kind is SpanKind {
  return SPAN_KINDS.some((span) => span === kind);
}

/** Размер шрифта подписи и кружка шага растёт вместе с толщиной линии */
export const textSize = (width: number) => Math.round(14 + width * 4.5);
export const stepRadius = (width: number) => Math.round(10 + width * 2.2);

/** Линии под 45°, квадрат и круг при зажатом Shift */
export function constrainEnd(kind: SpanKind, from: Point, to: Point): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (kind === "arrow" || kind === "line") {
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const length = Math.hypot(dx, dy);
    return { x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length };
  }
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: from.x + Math.sign(dx || 1) * side, y: from.y + Math.sign(dy || 1) * side };
}

/** Примерная ширина подписи без холста: хватает для выделения и перетаскивания */
function textBox(shape: TextShape): Rect {
  const size = textSize(shape.width);
  const lines = shape.text.split("\n");
  const longest = Math.max(...lines.map((line) => line.length), 1);
  return {
    x: shape.at.x,
    y: shape.at.y,
    width: longest * size * 0.6,
    height: lines.length * size * 1.25,
  };
}

function pointsBox(points: ReadonlyArray<Point>): Rect {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  return rectFromPoints(
    { x: Math.min(...xs), y: Math.min(...ys) },
    { x: Math.max(...xs), y: Math.max(...ys) },
  );
}

const BOUNDS = {
  span: (shape: SpanShape) => rectFromPoints(shape.from, shape.to),
  stroke: (shape: StrokeShape) => pointsBox(shape.points),
  text: textBox,
  step: (shape: StepShape) => {
    const radius = stepRadius(shape.width);
    return {
      x: shape.at.x - radius,
      y: shape.at.y - radius,
      width: radius * 2,
      height: radius * 2,
    };
  },
};

export function shapeBounds(shape: Shape): Rect {
  if (shape.kind === "text") {
    return BOUNDS.text(shape);
  }
  if (shape.kind === "step") {
    return BOUNDS.step(shape);
  }
  return "points" in shape ? BOUNDS.stroke(shape) : BOUNDS.span(shape);
}

function distanceToSegment(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared
    ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared))
    : 0;
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

function grow(rect: Rect, by: number): Rect {
  return {
    x: rect.x - by,
    y: rect.y - by,
    width: rect.width + by * 2,
    height: rect.height + by * 2,
  };
}

/** Попадает ли щелчок в пометку; у линий учитывается расстояние до самой линии */
export function hitsShape(shape: Shape, point: Point, tolerance: number): boolean {
  const reach = tolerance + shape.width;
  if (shape.kind === "arrow" || shape.kind === "line") {
    return distanceToSegment(point, shape.from, shape.to) <= reach;
  }
  if ("points" in shape) {
    return shape.points.some(
      (current, index) =>
        distanceToSegment(point, shape.points[index - 1] ?? current, current) <= reach,
    );
  }
  return containsPoint(grow(shapeBounds(shape), reach), point);
}

/** Верхняя пометка под курсором */
export function shapeAt(
  shapes: ReadonlyArray<Shape>,
  point: Point,
  tolerance: number,
): Shape | undefined {
  return shapes.findLast((shape) => hitsShape(shape, point, tolerance));
}

const shift = (point: Point, dx: number, dy: number): Point => ({
  x: point.x + dx,
  y: point.y + dy,
});

export function moveShape<T extends Shape>(shape: T, dx: number, dy: number): T {
  if ("points" in shape) {
    return { ...shape, points: shape.points.map((point) => shift(point, dx, dy)) };
  }
  if ("from" in shape) {
    return { ...shape, from: shift(shape.from, dx, dy), to: shift(shape.to, dx, dy) };
  }
  return { ...shape, at: shift(shape.at, dx, dy) };
}

/** Номер следующего шага: на один больше самого большого */
export function nextStepNumber(shapes: ReadonlyArray<Shape>): number {
  return Math.max(0, ...shapes.map((shape) => (shape.kind === "step" ? shape.number : 0))) + 1;
}

export function replaceShape(shapes: ReadonlyArray<Shape>, next: Shape): Shape[] {
  return shapes.map((shape) => (shape.id === next.id ? next : shape));
}

/** Слишком короткая пометка — случайный щелчок, её не сохраняем */
export function isMeaningful(shape: Shape): boolean {
  if (shape.kind === "text") {
    return shape.text.trim().length > 0;
  }
  if ("points" in shape) {
    return shape.points.length > 1;
  }
  if ("from" in shape) {
    return Math.hypot(shape.to.x - shape.from.x, shape.to.y - shape.from.y) >= 4;
  }
  return true;
}

let counter = 0;

export function newShapeId(): string {
  counter += 1;
  return `shape-${Date.now().toString(36)}-${counter}`;
}
