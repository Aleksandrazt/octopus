import type { SharedImage } from "@/app/slotRegistry";

import { illustrationSrc, PUBLICATION_KINDS, publicationsApi, type PublicationStatus } from "./api";

const ALL_STATUSES: ReadonlyArray<PublicationStatus> = ["draft", "in_progress", "published"];

/** Картинки недавно изменённых публикаций и рассказов для других разделов */
export async function recentPublicationImages(signal?: AbortSignal): Promise<SharedImage[]> {
  const pages = await Promise.all(
    PUBLICATION_KINDS.map((kind) => publicationsApi.list(ALL_STATUSES, kind, undefined, signal)),
  );
  return pages
    .flatMap((page) => page.items)
    .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())
    .flatMap((publication) =>
      publication.illustrations.map((illustration) => ({
        id: illustration.id,
        src: illustrationSrc(illustration),
        contentType: illustration.contentType,
        caption: illustration.caption ?? publication.title ?? "",
        sourceKey: `publications:${illustration.id}`,
      })),
    );
}
