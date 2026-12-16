import { useCallback, useEffect, useMemo, useState } from "react";

import { errorText } from "@/lib/errors";

import type { Picture } from "../images";
import { PRESETS, combine, type Adjustments } from "./adjustments";
import { applyGeometry, type Geometry } from "./geometry";
import { PhotoRenderer } from "./renderer";

/**
 * Длинная сторона кадра на вкладке «Кадр». Выравнивание горизонта пересчитывает фото
 * на каждом движении ползунка, а для рамки обрезки хватает уменьшенной копии
 */
const PREVIEW_SIDE = 2048;
/** Длинная сторона миниатюр фильтров */
const THUMBNAIL_SIDE = 168;

/**
 * Рендер фото на видимом холсте: картинка перезагружается при смене кадрирования,
 * а настройки применяются на каждом кадре без перезагрузки. Возвращает ref для холста
 */
export function usePhotoRenderer(
  picture: Picture,
  geometry: Geometry,
  cropMode: boolean,
  values: Adjustments,
) {
  const [renderer, setRenderer] = useState<PhotoRenderer | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canvasRef = useCallback((element: HTMLCanvasElement | null) => {
    if (!element) {
      return undefined;
    }
    try {
      const created = new PhotoRenderer(element);
      setRenderer(created);
      return () => {
        created.dispose({ releaseContext: false });
        setRenderer(null);
      };
    } catch (failure) {
      setError(errorText(failure, "Фоторедактору нужна поддержка WebGL"));
      return undefined;
    }
  }, []);

  const source = useMemo(
    () =>
      renderer
        ? applyGeometry(picture, geometry, {
            crop: !cropMode,
            maxSide: cropMode ? Math.min(PREVIEW_SIDE, renderer.maxSize) : renderer.maxSize,
          })
        : null,
    [renderer, picture, geometry, cropMode],
  );

  useEffect(() => {
    if (renderer && source) {
      renderer.setImage(source);
    }
  }, [renderer, source]);

  useEffect(() => {
    if (renderer && source) {
      renderer.render(values);
    }
  }, [renderer, source, values]);

  return { canvasRef, error };
}

/**
 * Миниатюры фильтров на маленькой копии фото: отдельный холст и рендер, чтобы не
 * трогать основной. Пересчитываются, когда меняется кадр или ручные настройки
 * перестают меняться
 */
export function usePresetThumbnails(
  picture: Picture,
  geometry: Geometry,
  user: Adjustments,
): ReadonlyMap<string, string> {
  const settled = useSettled(user);
  return useMemo(() => renderThumbnails(picture, geometry, settled), [picture, geometry, settled]);
}

function renderThumbnails(
  picture: Picture,
  geometry: Geometry,
  user: Adjustments,
): ReadonlyMap<string, string> {
  let renderer: PhotoRenderer;
  try {
    renderer = new PhotoRenderer(document.createElement("canvas"));
  } catch {
    // Без WebGL миниатюр нет, фильтры подписаны названиями
    return new Map();
  }
  try {
    renderer.setImage(applyGeometry(picture, geometry, { crop: true, maxSide: THUMBNAIL_SIDE }));
    return new Map(
      PRESETS.map((preset) => {
        renderer.render(combine(user, preset, 1));
        return [preset.id, renderer.canvas.toDataURL("image/jpeg", 0.8)] as const;
      }),
    );
  } finally {
    renderer.dispose();
  }
}

/** Значение, которое не меняется уже полсекунды */
function useSettled(value: Adjustments): Adjustments {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), 500);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}
