import { createCanvas, type Picture } from "../images";
import { rectFromPoints, type Point } from "../region";
import {
  stepRadius,
  textSize,
  type Annotated,
  type Shape,
  type ShapeKind,
  type SpanShape,
  type StepShape,
  type StrokeShape,
  type TextShape,
} from "./shapes";

const FONT = '600 {size}px "Inter", "Segoe UI", system-ui, sans-serif';
/** Во сколько раз уменьшается область при пикселизации: крупные блоки текст не выдают */
const PIXELATE_FACTOR = 14;
const MARKER_ALPHA = 0.38;
const HIGHLIGHT_ALPHA = 0.3;

interface DrawContext {
  readonly ctx: CanvasRenderingContext2D;
  /** Исходная картинка: из неё берётся область для размытия */
  readonly picture: Picture;
}

type Drawer<T extends Shape> = (shape: T, draw: DrawContext) => void;

function prepareStroke(ctx: CanvasRenderingContext2D, shape: Shape) {
  ctx.strokeStyle = shape.color;
  ctx.fillStyle = shape.color;
  ctx.lineWidth = shape.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
}

/** Тёмная обводка под цветной линией: пометка видна и на светлом, и на тёмном фоне */
function withHalo(ctx: CanvasRenderingContext2D, shape: Shape, paint: () => void) {
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
  ctx.shadowBlur = Math.max(2, shape.width);
  paint();
  ctx.restore();
}

const drawLine: Drawer<SpanShape> = (shape, { ctx }) =>
  withHalo(ctx, shape, () => {
    ctx.beginPath();
    ctx.moveTo(shape.from.x, shape.from.y);
    ctx.lineTo(shape.to.x, shape.to.y);
    ctx.stroke();
  });

/** Стрелка с заполненным наконечником; древко заканчивается у основания наконечника */
const drawArrow: Drawer<SpanShape> = (shape, { ctx }) =>
  withHalo(ctx, shape, () => {
    const { from, to } = shape;
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const head = Math.min(length * 0.6, 10 + shape.width * 3.2);
    const base: Point = {
      x: to.x - Math.cos(angle) * head * 0.8,
      y: to.y - Math.sin(angle) * head * 0.8,
    };
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(base.x, base.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(to.x, to.y);
    [-1, 1].forEach((side) =>
      ctx.lineTo(
        to.x - Math.cos(angle + side * 0.45) * head,
        to.y - Math.sin(angle + side * 0.45) * head,
      ),
    );
    ctx.closePath();
    ctx.fill();
  });

const drawRect: Drawer<SpanShape> = (shape, { ctx }) =>
  withHalo(ctx, shape, () => {
    const rect = rectFromPoints(shape.from, shape.to);
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.width, rect.height, Math.min(6, shape.width * 1.5));
    ctx.stroke();
  });

const drawEllipse: Drawer<SpanShape> = (shape, { ctx }) =>
  withHalo(ctx, shape, () => {
    const rect = rectFromPoints(shape.from, shape.to);
    ctx.beginPath();
    ctx.ellipse(
      rect.x + rect.width / 2,
      rect.y + rect.height / 2,
      rect.width / 2,
      rect.height / 2,
      0,
      0,
      Math.PI * 2,
    );
    ctx.stroke();
  });

/** Полупрозрачная заливка, как маркер по тексту */
const drawHighlight: Drawer<SpanShape> = (shape, { ctx }) => {
  const rect = rectFromPoints(shape.from, shape.to);
  ctx.save();
  ctx.globalAlpha = HIGHLIGHT_ALPHA;
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
};

/** Пикселизация: область уменьшается и растягивается обратно без сглаживания */
const drawBlur: Drawer<SpanShape> = (shape, { ctx, picture }) => {
  const rect = rectFromPoints(shape.from, shape.to);
  if (rect.width < 1 || rect.height < 1) {
    return;
  }
  const small = createCanvas({
    width: Math.max(1, Math.round(rect.width / PIXELATE_FACTOR)),
    height: Math.max(1, Math.round(rect.height / PIXELATE_FACTOR)),
  });
  small.context.drawImage(
    picture,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
    0,
    0,
    small.canvas.width,
    small.canvas.height,
  );
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small.canvas, rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
};

/** Кривая через середины отрезков: линия от руки выходит гладкой */
function tracePath(ctx: CanvasRenderingContext2D, points: ReadonlyArray<Point>) {
  const [first, ...rest] = points;
  if (!first) {
    return;
  }
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  rest.forEach((point, index) => {
    const next = rest[index + 1];
    if (next) {
      ctx.quadraticCurveTo(point.x, point.y, (point.x + next.x) / 2, (point.y + next.y) / 2);
    } else {
      ctx.lineTo(point.x, point.y);
    }
  });
  ctx.stroke();
}

const drawPen: Drawer<StrokeShape> = (shape, { ctx }) =>
  withHalo(ctx, shape, () => tracePath(ctx, shape.points));

const drawMarker: Drawer<StrokeShape> = (shape, { ctx }) => {
  ctx.save();
  ctx.globalAlpha = MARKER_ALPHA;
  ctx.lineWidth = shape.width * 4;
  ctx.lineCap = "square";
  tracePath(ctx, shape.points);
  ctx.restore();
};

const drawText: Drawer<TextShape> = (shape, { ctx }) => {
  const size = textSize(shape.width);
  ctx.save();
  ctx.font = FONT.replace("{size}", String(size));
  ctx.textBaseline = "top";
  // Мягкая тень вместо обводки: подпись читается на любом фоне и не выглядит грязной
  ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
  ctx.shadowBlur = Math.max(2, size / 6);
  ctx.shadowOffsetY = Math.max(1, size / 20);
  shape.text.split("\n").forEach((line, index) => {
    ctx.fillText(line, shape.at.x, shape.at.y + index * size * 1.25);
  });
  ctx.restore();
};

/** Кружок с номером шага инструкции */
const drawStep: Drawer<StepShape> = (shape, { ctx }) => {
  const radius = stepRadius(shape.width);
  withHalo(ctx, shape, () => {
    ctx.beginPath();
    ctx.arc(shape.at.x, shape.at.y, radius, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.save();
  ctx.fillStyle = "#ffffff";
  ctx.font = FONT.replace("{size}", String(Math.round(radius * 1.15)));
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(shape.number), shape.at.x, shape.at.y + radius * 0.06);
  ctx.restore();
};

/** Как рисовать каждый вид пометки: новый вид — новая запись */
const DRAWERS: { readonly [K in ShapeKind]: Drawer<Extract<Shape, { kind: K }>> } = {
  arrow: drawArrow,
  line: drawLine,
  rect: drawRect,
  ellipse: drawEllipse,
  highlight: drawHighlight,
  blur: drawBlur,
  pen: drawPen,
  marker: drawMarker,
  text: drawText,
  step: drawStep,
};

export function drawShape(shape: Shape, draw: DrawContext): void {
  const drawer = DRAWERS[shape.kind] as Drawer<Shape>;
  draw.ctx.save();
  prepareStroke(draw.ctx, shape);
  drawer(shape, draw);
  draw.ctx.restore();
}

/**
 * Нарисовать картинку с пометками. Холст должен быть размером с рамку обрезки
 * или с картинку, если обрезки нет
 */
export function renderDocument(
  ctx: CanvasRenderingContext2D,
  picture: Picture,
  document: Annotated,
  extra: ReadonlyArray<Shape> = [],
): void {
  const crop = document.crop ?? { x: 0, y: 0, width: picture.width, height: picture.height };
  ctx.save();
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.translate(-crop.x, -crop.y);
  ctx.drawImage(picture, 0, 0);
  [...document.shapes, ...extra].forEach((shape) => drawShape(shape, { ctx, picture }));
  ctx.restore();
}
