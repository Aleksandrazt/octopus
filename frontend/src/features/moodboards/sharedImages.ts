import type { SharedImage } from "@/app/slotRegistry";

import { boardSrc, moodboardsApi } from "./api";

/** Недавно добавленные мудборды для других разделов */
export async function recentMoodboards(signal?: AbortSignal): Promise<SharedImage[]> {
  const [page, { folders }] = await Promise.all([
    moodboardsApi.boards({}, undefined, signal),
    moodboardsApi.folders(signal),
  ]);
  const titles = new Map(folders.map((folder) => [folder.id, folder.title]));
  return page.items.map((board) => {
    const folder = board.folderId ? titles.get(board.folderId) : undefined;
    return {
      id: board.id,
      src: boardSrc(board.id),
      contentType: board.contentType,
      caption: board.title,
      sourceKey: `moodboards:${board.id}`,
      group: board.title,
      labels: folder ? [folder] : [],
    };
  });
}
