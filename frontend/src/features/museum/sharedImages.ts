import type { SharedImage } from "@/app/slotRegistry";

import { museumApi } from "./api";
import { sharedPicture } from "./options";

/** Изображения недавно добавленных работ музея для других разделов */
export async function recentMuseumImages(signal?: AbortSignal): Promise<SharedImage[]> {
  const page = await museumApi.works({}, undefined, signal);
  return page.items.flatMap((work) => {
    const picture = sharedPicture(work);
    // Изображение без своей подписи подписывается работой: «название, автор»
    const labels = work.tags.map((tag) => `#${tag}`);
    return picture.images.map((image) => ({
      ...image,
      caption: image.caption || picture.caption,
      group: work.title,
      labels,
    }));
  });
}
