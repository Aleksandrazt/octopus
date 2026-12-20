import type { SharedImage } from "@/app/slotRegistry";

import { imageSrc, trackerApi } from "./api";
import { KIND_LABELS } from "./options";

const RECENT_FIRST = { field: "updated_at", direction: "desc" } as const;

/** Кадры и обложки недавно изменённых позиций трекера для других разделов */
export async function recentTrackerImages(signal?: AbortSignal): Promise<SharedImage[]> {
  const page = await trackerApi.list({ kinds: [] }, RECENT_FIRST, undefined, signal);
  return page.items.flatMap((item) =>
    item.images.map((image) => ({
      id: image.id,
      src: imageSrc(image),
      contentType: image.contentType,
      caption: image.caption ?? item.title,
      sourceKey: `tracker:${image.id}`,
      group: item.title,
      labels: [KIND_LABELS[item.kind]],
    })),
  );
}
