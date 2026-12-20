import type { SharedImage } from "@/app/slotRegistry";

import { diaryApi } from "./api";

/** Фото последних записей дневника для других разделов; видео сюда не попадают */
export async function recentDiaryImages(signal?: AbortSignal): Promise<SharedImage[]> {
  const entries = await diaryApi.recent(signal);
  return entries.flatMap((entry) =>
    entry.photos
      .filter((photo) => photo.kind === "photo")
      .map((photo) => ({
        id: photo.id,
        src: photo.src,
        contentType: photo.contentType,
        caption: photo.caption ?? entry.title ?? "",
        sourceKey: `diary:${photo.id}`,
        // Запись без заголовка узнаётся по дню: поиск «2025-05» находит фото мая
        group: entry.title || entry.date,
        labels: photo.tags.map((tag) => `#${tag}`),
      })),
  );
}
