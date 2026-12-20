import type { ReactNode } from "react";

import type { LightboxSlide } from "@/components/ui";

import type { Photo } from "./api";
import { VideoPlayer } from "./PhotoCard";

/**
 * Слайды просмотрщика из фото и видео дневника. Видео играет в своём проигрывателе,
 * actions добавляет под подпись действия слайда, например переход к дню
 */
export function photoSlides<T extends Photo>(
  media: ReadonlyArray<T>,
  actions?: (photo: T) => ReactNode,
): LightboxSlide[] {
  return media.map((photo) => ({
    id: photo.id,
    src: photo.src,
    alt: photo.caption ?? (photo.kind === "video" ? "Видео" : "Фото"),
    caption: photo.caption,
    content:
      photo.kind === "video" ? (
        <VideoPlayer key={photo.id} photo={photo} className="max-h-full" />
      ) : undefined,
    actions: actions?.(photo),
  }));
}
