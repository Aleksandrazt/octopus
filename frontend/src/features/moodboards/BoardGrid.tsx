import { ChevronLeft, ChevronRight, Pencil, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Slot } from "@/app/Slot";
import {
  Button,
  Confirm,
  IconButton,
  ImageLink,
  InlineNotice,
  type LightboxSlide,
  LoadingNote,
} from "@/components/ui";
import { formatShortDay } from "@/lib/dates";

import { boardSrc, type Board, type BoardFilter } from "./api";
import { BoardDialog } from "./BoardDialog";
import { boardDropTarget, startBoardDrag } from "./boardDrag";
import { useBoards, useDeleteBoard, useUpdateBoard } from "./hooks";

const OVERLAY_BUTTON = "bg-black/60 text-white";

interface BoardGridProps {
  readonly filter: BoardFilter;
  /** Можно ли менять порядок: в папке да, в результатах поиска нет */
  readonly ordered: boolean;
  /** Что показать, когда мудбордов нет */
  readonly empty: ReactNode;
}

/** Сетка мудбордов: просмотр во весь экран, порядок перетаскиванием и стрелками */
export function BoardGrid({ filter, ordered, empty }: BoardGridProps) {
  const { boards, isPending, isError, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useBoards(filter);
  const [edited, setEdited] = useState<Board | null>(null);
  const update = useUpdateBoard();
  if (isPending) {
    return <LoadingNote />;
  }
  if (isError) {
    return <InlineNotice>Не удалось загрузить мудборды: {error.message}</InlineNotice>;
  }
  if (!boards.length) {
    return empty;
  }
  const slides = boards.map((board) => ({
    id: board.id,
    src: boardSrc(board.id),
    alt: board.title,
    caption: board.title,
  }));
  const move = (id: string, position: number) => update.mutate({ id, changes: { position } });
  return (
    <>
      <ul aria-label="Мудборды" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {boards.map((board, index) => (
          <BoardCard
            key={board.id}
            board={board}
            slides={slides}
            index={index}
            last={!hasNextPage && index === boards.length - 1}
            onMove={ordered ? move : undefined}
            onEdit={() => setEdited(board)}
          />
        ))}
      </ul>
      {hasNextPage ? (
        <Button
          className="self-center"
          disabled={isFetchingNextPage}
          onClick={() => void fetchNextPage()}
        >
          {isFetchingNextPage ? "Загрузка…" : "Показать ещё"}
        </Button>
      ) : null}
      {edited ? <BoardDialog board={edited} onClose={() => setEdited(null)} /> : null}
    </>
  );
}

interface BoardCardProps {
  readonly board: Board;
  readonly slides: ReadonlyArray<LightboxSlide>;
  readonly index: number;
  readonly last: boolean;
  /** Поставить мудборд на место; нет — порядок здесь не меняется */
  readonly onMove?: (boardId: string, position: number) => void;
  readonly onEdit: () => void;
}

function BoardCard({ board, slides, index, last, onMove, onEdit }: BoardCardProps) {
  const remove = useDeleteBoard();
  return (
    <li
      aria-label={board.title}
      draggable
      onDragStart={(event) => startBoardDrag(event, board.id)}
      {...(onMove ? boardDropTarget((id) => id !== board.id && onMove(id, index)) : {})}
      className="group relative flex flex-col overflow-hidden rounded-xl border border-line bg-panel hover:border-section-moodboards/60"
    >
      {/* Тянется вся карточка, а не ссылка на картинку */}
      <ImageLink href={boardSrc(board.id)} slides={slides} index={index} draggable={false}>
        <img
          src={boardSrc(board.id)}
          alt={board.title}
          loading="lazy"
          draggable={false}
          className="aspect-square w-full bg-black/30 object-contain"
        />
      </ImageLink>
      <div className="flex min-w-0 flex-col gap-0.5 p-2 text-sm">
        <p title={board.title} className="truncate font-medium">
          {board.title}
        </p>
        {board.trackerItemId ? (
          <Slot name="moodboardTrackerLink" props={{ itemId: board.trackerItemId }} />
        ) : null}
        {board.madeOn ? <p className="text-xs text-faint">{formatShortDay(board.madeOn)}</p> : null}
      </div>
      <span className="absolute top-2 right-2 flex gap-1 opacity-100 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
        {onMove ? (
          <>
            <IconButton
              label={`Раньше: ${board.title}`}
              size="sm"
              className={OVERLAY_BUTTON}
              disabled={index === 0}
              onClick={() => onMove(board.id, index - 1)}
            >
              <ChevronLeft className="size-3.5" />
            </IconButton>
            <IconButton
              label={`Позже: ${board.title}`}
              size="sm"
              className={OVERLAY_BUTTON}
              disabled={last}
              onClick={() => onMove(board.id, index + 1)}
            >
              <ChevronRight className="size-3.5" />
            </IconButton>
          </>
        ) : null}
        <IconButton
          label={`Изменить: ${board.title}`}
          size="sm"
          className={OVERLAY_BUTTON}
          onClick={onEdit}
        >
          <Pencil className="size-3.5" />
        </IconButton>
        <Confirm
          trigger={
            <IconButton label={`Удалить: ${board.title}`} size="sm" className={OVERLAY_BUTTON}>
              <Trash2 className="size-3.5" />
            </IconButton>
          }
          title="Удалить мудборд?"
          subject={board.title}
          description="Картинка удалится без возможности восстановления."
          confirmLabel="Удалить"
          onConfirm={() => remove.mutate(board.id)}
        />
      </span>
    </li>
  );
}
