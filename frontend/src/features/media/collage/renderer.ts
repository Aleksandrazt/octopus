import { createCanvas, pictureSize, type Picture } from "../images";
import type { Rect, Size } from "../region";
import { cellRect, collageSize, coverRect, findLayout } from "./layouts";
import { findCaptionStyle, slotsOf, type Caption, type CollageScene } from "./scene";

/** Где на коллаже ячейки и подписи, в пикселях макета: по ним ловится перетаскивание */
export interface CollageGeometry {
  readonly size: Size;
  readonly cells: ReadonlyArray<Rect>;
  readonly captions: ReadonlyArray<Rect>;
}

/** Межстрочный интервал подписи в долях размера шрифта */
const LINE_HEIGHT = 1.2;
/** Поля плашки вокруг текста в долях размера шрифта */
const PLATE_PADDING = 0.45;
const PLATE_COLOR = "rgba(0, 0, 0, 0.38)";
const SHADOW_COLOR = "rgba(0, 0, 0, 0.45)";
/** Средняя ширина буквы, если браузер не измерил текст */
const FALLBACK_CHAR_WIDTH = 0.55;

/** Ячейки и рамки подписей без рисования: нужны и превью, и сохранению */
export function collageGeometry(
  scene: CollageScene,
  measure: (caption: Caption) => Size,
): CollageGeometry {
  const size = collageSize(scene.aspect);
  const cells = findLayout(scene.layoutId).cells.map((cell) => cellRect(cell, size, scene.gap));
  const captions = scene.captions.map((caption) => {
    const box = measure(caption);
    return {
      x: caption.x * size.width - box.width / 2,
      y: caption.y * size.height - box.height / 2,
      width: box.width,
      height: box.height,
    };
  });
  return { size, cells, captions };
}

/**
 * Нарисовать коллаж в масштабе scale от макета: 1 — превью, 2 — файл для ленты.
 * Пустые ячейки рисуются только в превью, в файл они уходят цветом фона
 */
export function drawCollage(
  context: CanvasRenderingContext2D,
  scene: CollageScene,
  photos: ReadonlyMap<number, Picture>,
  { scale = 1, placeholders = false }: { scale?: number; placeholders?: boolean } = {},
): CollageGeometry {
  const geometry = collageGeometry(scene, (caption) => measureCaption(context, caption));
  context.save();
  context.scale(scale, scale);
  context.fillStyle = scene.background;
  context.fillRect(0, 0, geometry.size.width, geometry.size.height);

  slotsOf(scene).forEach((slot, index) => {
    const cell = geometry.cells[index];
    const picture = slot.photo === null ? undefined : photos.get(slot.photo);
    if (!cell) {
      return;
    }
    if (picture) {
      drawPhoto(context, picture, cell, scene.radius, slot.framing);
    } else if (placeholders) {
      drawPlaceholder(context, cell, scene.radius);
    }
  });

  scene.captions.forEach((caption, index) => {
    const box = geometry.captions[index];
    if (box) {
      drawCaption(context, caption, box);
    }
  });
  context.restore();
  return geometry;
}

/** Собрать коллаж в отдельный холст в полном размере */
export function renderCollage(
  scene: CollageScene,
  photos: ReadonlyMap<number, Picture>,
  scale: number,
): HTMLCanvasElement {
  const size = collageSize(scene.aspect);
  const { canvas, context } = createCanvas({
    width: size.width * scale,
    height: size.height * scale,
  });
  context.imageSmoothingQuality = "high";
  drawCollage(context, scene, photos, { scale });
  return canvas;
}

function roundedPath(context: CanvasRenderingContext2D, rect: Rect, radius: number) {
  const corner = Math.min(radius, rect.width / 2, rect.height / 2);
  context.beginPath();
  context.roundRect(rect.x, rect.y, rect.width, rect.height, corner);
}

function drawPhoto(
  context: CanvasRenderingContext2D,
  picture: Picture,
  cell: Rect,
  radius: number,
  framing: Parameters<typeof coverRect>[2],
) {
  const drawn = coverRect(pictureSize(picture), cell, framing);
  context.save();
  roundedPath(context, cell, radius);
  context.clip();
  context.drawImage(picture, drawn.x, drawn.y, drawn.width, drawn.height);
  context.restore();
}

function drawPlaceholder(context: CanvasRenderingContext2D, cell: Rect, radius: number) {
  context.save();
  roundedPath(context, cell, radius);
  context.fillStyle = "rgba(127, 127, 127, 0.18)";
  context.fill();
  context.restore();
}

function captionLines(caption: Caption): string[] {
  const style = findCaptionStyle(caption.styleId);
  const text = style.uppercase ? caption.text.toUpperCase() : caption.text;
  return text.split("\n");
}

function applyFont(context: CanvasRenderingContext2D, caption: Caption) {
  const style = findCaptionStyle(caption.styleId);
  context.font = `${style.italic ? "italic " : ""}${style.weight} ${caption.size}px ${style.family}`;
  // Разрядку знают не все браузеры: без неё текст просто плотнее
  if ("letterSpacing" in context) {
    context.letterSpacing = `${style.tracking * caption.size}px`;
  }
}

/** Размер подписи вместе с плашкой */
export function measureCaption(context: CanvasRenderingContext2D, caption: Caption): Size {
  context.save();
  applyFont(context, caption);
  const lines = captionLines(caption);
  const widest = Math.max(
    ...lines.map(
      (line) =>
        context.measureText(line)?.width ?? line.length * caption.size * FALLBACK_CHAR_WIDTH,
    ),
  );
  context.restore();
  const padding = caption.size * PLATE_PADDING;
  return {
    width: widest + 2 * padding,
    height: lines.length * caption.size * LINE_HEIGHT + 2 * padding,
  };
}

function drawCaption(context: CanvasRenderingContext2D, caption: Caption, box: Rect) {
  const lines = captionLines(caption);
  context.save();
  if (caption.plate) {
    roundedPath(context, box, caption.size * PLATE_PADDING);
    context.fillStyle = PLATE_COLOR;
    context.fill();
  }
  applyFont(context, caption);
  context.fillStyle = caption.color;
  context.textAlign = "center";
  context.textBaseline = "middle";
  if (caption.shadow) {
    context.shadowColor = SHADOW_COLOR;
    context.shadowBlur = caption.size * 0.25;
    context.shadowOffsetY = caption.size * 0.04;
  }
  const lineHeight = caption.size * LINE_HEIGHT;
  const firstLine = box.y + box.height / 2 - ((lines.length - 1) * lineHeight) / 2;
  const center = box.x + box.width / 2;
  lines.forEach((line, index) => context.fillText(line, center, firstLine + index * lineHeight));
  context.restore();
}
