import { Images } from "lucide-react";
import { Link } from "react-router";

import type { SlotContracts } from "@/app/slotRegistry";
import { FOCUS_RING } from "@/components/ui/styles";
import { cn } from "@/lib/cn";

import type { Board, Folder } from "./api";
import { useFolders, useItemBoards } from "./hooks";
import { folderPath } from "./options";

interface MoodboardLink {
  readonly path: string;
  readonly title: string;
}

/**
 * Куда ведёт позиция: папки, связанные с ней, и папки её мудбордов без повторов.
 * Мудборды без папки лежат на главной мудбордов, поэтому ссылка на них одна
 */
function moodboardLinks(
  itemId: string,
  boards: ReadonlyArray<Board>,
  folders: ReadonlyArray<Folder>,
): ReadonlyArray<MoodboardLink> {
  const used = new Set(boards.map((board) => board.folderId));
  const links = folders
    .filter((folder) => folder.trackerItemId === itemId || used.has(folder.id))
    .map((folder) => ({ path: folderPath(folder.id), title: folder.title }));
  return used.has(null) ? [...links, { path: folderPath(null), title: "Без папки" }] : links;
}

/** Обратные ссылки с позиции трекера на её мудборды; без мудбордов ничего не показывает */
export function ItemMoodboardLinks({ itemId }: SlotContracts["trackerItemLinks"]) {
  const { boards } = useItemBoards(itemId);
  const { data } = useFolders();
  const links = moodboardLinks(itemId, boards, data?.folders ?? []);
  if (!links.length) {
    return null;
  }
  return (
    <nav
      aria-label="Мудборды позиции"
      className="flex items-center gap-1 text-xs whitespace-nowrap text-section-moodboards"
    >
      <span className="inline-flex items-center gap-1 text-muted">
        <Images className="size-3.5 shrink-0" />
        <span className="max-sm:sr-only">Мудборды:</span>
      </span>
      {links.map(({ path, title }) => (
        <Link
          key={path}
          to={path}
          title={title}
          // Рамка фокуса внутри: снаружи её обрезала бы прокрутка строки
          className={cn(
            "max-w-48 shrink-0 truncate rounded-sm px-1.5 py-0.5 hover:underline focus-visible:ring-inset",
            FOCUS_RING,
          )}
        >
          {title}
        </Link>
      ))}
    </nav>
  );
}
