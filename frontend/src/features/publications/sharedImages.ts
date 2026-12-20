import type { SharedImage } from "@/app/slotRegistry";

import {
  illustrationSrc,
  PUBLICATION_KINDS,
  publicationsApi,
  type Publication,
  type PublicationStatus,
} from "./api";
import { KIND_LABELS } from "./options";
import { publicationSource, SOURCE_LABELS } from "./sources";

const ALL_STATUSES: ReadonlyArray<PublicationStatus> = ["draft", "in_progress", "published"];
const UNTITLED = "Без названия";

/** Метки публикации для отбора картинок: источник, вид и теги */
function publicationLabels(publication: Publication): string[] {
  return [
    SOURCE_LABELS[publicationSource(publication.sourceKey).kind],
    KIND_LABELS[publication.kind],
    ...publication.tags.map((tag) => `#${tag}`),
  ];
}

/** Картинки недавно изменённых публикаций и рассказов для других разделов */
export async function recentPublicationImages(signal?: AbortSignal): Promise<SharedImage[]> {
  const pages = await Promise.all(
    PUBLICATION_KINDS.map((kind) =>
      publicationsApi.list({ statuses: ALL_STATUSES, kind }, undefined, signal),
    ),
  );
  return pages
    .flatMap((page) => page.items)
    .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())
    .flatMap((publication) => {
      const labels = publicationLabels(publication);
      return publication.illustrations.map((illustration) => ({
        id: illustration.id,
        src: illustrationSrc(illustration),
        contentType: illustration.contentType,
        caption: illustration.caption ?? publication.title ?? "",
        sourceKey: `publications:${illustration.id}`,
        group: publication.title || UNTITLED,
        labels,
      }));
    });
}
