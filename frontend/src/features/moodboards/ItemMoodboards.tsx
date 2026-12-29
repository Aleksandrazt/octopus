import { Folder as FolderIcon, ImagePlus } from "lucide-react";
import { Link } from "react-router";

import type { SlotContracts } from "@/app/slotRegistry";
import { buttonClassName, ImageLink } from "@/components/ui";
import { imagesOnly } from "@/lib/files";

import { boardSrc } from "./api";
import { useAddBoards, useBoards, useFolders } from "./hooks";
import { boardsWord, IMAGE_TYPE_LIST, IMAGE_TYPES } from "./options";

/** Папки и мудборды позиции трекера: ссылки на папки, миниатюры и добавление новых сразу со связью */
export function ItemMoodboards({ itemId, title }: SlotContracts["trackerItemGallery"]) {
  const { boards, isPending, isError } = useBoards({ trackerItemId: itemId });
  const folders = useFolders().data?.folders.filter((folder) => folder.trackerItemId === itemId);
  const add = useAddBoards();
  if (isPending || isError) {
    return null;
  }
  const slides = boards.map((board) => ({
    id: board.id,
    src: boardSrc(board.id),
    alt: board.title,
    caption: board.title,
  }));
  const addFiles = (files: ReadonlyArray<File>) => {
    const images = imagesOnly(files, IMAGE_TYPE_LIST);
    if (images.length) {
      add.mutate(images.map((file) => ({ file, draft: { title, trackerItemId: itemId } })));
    }
  };
  return (
    <section aria-label="Мудборды" className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-muted">Мудборды</h3>
      {folders?.length ? (
        <ul aria-label="Папки мудбордов" className="flex flex-wrap gap-2">
          {folders.map((folder) => (
            <li key={folder.id} className="max-w-full">
              <Link
                to={`/moodboards/${folder.id}`}
                className="flex items-center gap-2 rounded-lg border border-line bg-panel p-2 text-sm hover:border-section-moodboards/60"
              >
                {folder.coverBoardId ? (
                  <img
                    src={boardSrc(folder.coverBoardId)}
                    alt=""
                    loading="lazy"
                    className="size-10 shrink-0 rounded object-cover"
                  />
                ) : (
                  <FolderIcon className="size-5 shrink-0 text-faint" />
                )}
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{folder.title}</span>
                  <span className="text-xs text-muted">
                    {folder.boards} {boardsWord(folder.boards)}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {boards.length ? (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {boards.map((board, index) => (
            <li key={board.id} className="flex min-w-0 flex-col gap-1">
              <ImageLink
                href={boardSrc(board.id)}
                slides={slides}
                index={index}
                className="overflow-hidden rounded-md"
              >
                <img
                  src={boardSrc(board.id)}
                  alt={board.title}
                  loading="lazy"
                  className="aspect-square w-full bg-black/30 object-contain"
                />
              </ImageLink>
              <Link
                to={board.folderId ? `/moodboards/${board.folderId}` : "/moodboards"}
                title="Открыть папку мудборда"
                className="truncate text-xs text-muted hover:text-ink"
              >
                {board.title}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      <label
        className={buttonClassName({
          variant: "ghost",
          className: "w-fit cursor-pointer border border-dashed border-line",
        })}
      >
        <ImagePlus className="size-4" />
        {add.isPending ? "Загружаю…" : "Добавить мудборд"}
        <input
          type="file"
          accept={IMAGE_TYPES}
          multiple
          aria-label="Добавить мудборд"
          disabled={add.isPending}
          className="sr-only"
          onChange={(event) => {
            addFiles([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
      </label>
    </section>
  );
}
