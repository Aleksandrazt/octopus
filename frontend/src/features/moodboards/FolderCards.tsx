import { ChevronLeft, ChevronRight, Folder as FolderIcon } from "lucide-react";
import { Link } from "react-router";

import { Slot } from "@/app/Slot";
import { IconButton } from "@/components/ui";

import { boardSrc, type Folder } from "./api";
import { boardDropTarget } from "./boardDrag";
import { useUpdateBoard, useUpdateFolder } from "./hooks";
import { boardsWord } from "./options";

interface FolderCardsProps {
  readonly folders: ReadonlyArray<Folder>;
  /** Адрес главной мудбордов, под которым открываются папки */
  readonly basePath: string;
}

/** Папки по порядку: обложка, название и число мудбордов; на папку можно бросить мудборд */
export function FolderCards({ folders, basePath }: FolderCardsProps) {
  const updateFolder = useUpdateFolder();
  const updateBoard = useUpdateBoard();
  return (
    <ul aria-label="Папки" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {folders.map((folder, index) => {
        const move = (position: number) =>
          updateFolder.mutate({ id: folder.id, draft: { position } });
        return (
          <li
            key={folder.id}
            aria-label={folder.title}
            className="group relative flex flex-col overflow-hidden rounded-xl border border-line bg-panel transition hover:border-section-moodboards/60"
            {...boardDropTarget((id) =>
              updateBoard.mutate({ id, changes: { folderId: folder.id } }),
            )}
          >
            <Link to={`${basePath}/${folder.id}`} draggable={false} className="flex flex-col">
              {folder.coverBoardId ? (
                <img
                  src={boardSrc(folder.coverBoardId)}
                  alt=""
                  loading="lazy"
                  draggable={false}
                  className="aspect-[4/3] w-full object-cover"
                />
              ) : (
                <span className="grid aspect-[4/3] w-full place-items-center text-faint">
                  <FolderIcon className="size-8" />
                </span>
              )}
              <span className="flex min-w-0 flex-col p-3">
                <span className="truncate font-semibold">{folder.title}</span>
                <span className="text-sm text-muted">
                  {folder.boards} {boardsWord(folder.boards)}
                </span>
              </span>
            </Link>
            {folder.trackerItemId ? (
              <div className="px-3 pb-3">
                <Slot name="moodboardTrackerLink" props={{ itemId: folder.trackerItemId }} />
              </div>
            ) : null}
            <span className="absolute top-2 right-2 flex gap-1 opacity-100 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
              <IconButton
                label={`Папка раньше: ${folder.title}`}
                size="sm"
                className="bg-black/60 text-white"
                disabled={index === 0}
                onClick={() => move(index - 1)}
              >
                <ChevronLeft className="size-3.5" />
              </IconButton>
              <IconButton
                label={`Папка позже: ${folder.title}`}
                size="sm"
                className="bg-black/60 text-white"
                disabled={index === folders.length - 1}
                onClick={() => move(index + 1)}
              >
                <ChevronRight className="size-3.5" />
              </IconButton>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
