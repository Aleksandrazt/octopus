import { MediaOutputError } from "./output";
import type { Rect, Size } from "./region";

/** Картинка, которую можно рисовать на холсте и знать её размер */
export type Picture = HTMLCanvasElement | ImageBitmap;

export function pictureSize(picture: Picture): Size {
  return { width: picture.width, height: picture.height };
}

/** Новый холст заданного размера с 2D-контекстом */
export function createCanvas(size: Size): {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
} {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(size.width));
  canvas.height = Math.max(1, Math.round(size.height));
  const context = canvas.getContext("2d");
  if (!context) {
    throw new MediaOutputError("Браузер не дал холст для рисования");
  }
  return { canvas, context };
}

/** Вырезать часть картинки в новый холст */
export function cropPicture(picture: Picture, rect: Rect): HTMLCanvasElement {
  const { canvas, context } = createCanvas(rect);
  context.drawImage(
    picture,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
    0,
    0,
    rect.width,
    rect.height,
  );
  return canvas;
}

/** Расшифровать файл картинки; поворот из EXIF браузер применяет сам */
export async function decodeImage(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob);
  } catch (error) {
    throw new MediaOutputError("Не удалось открыть картинку: формат не поддерживается", {
      cause: error,
    });
  }
}

/** Типы картинок, которые открывают редакторы */
export const IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/bmp",
  "image/avif",
];
