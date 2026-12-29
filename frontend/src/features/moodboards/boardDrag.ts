import type { DragEvent } from "react";

/** Тип данных перетаскивания: карточка принимает только мудборды, а не файлы и текст */
const DRAG_TYPE = "application/x-octopus-moodboard";

export function startBoardDrag(event: DragEvent, boardId: string): void {
  event.dataTransfer.setData(DRAG_TYPE, boardId);
  event.dataTransfer.effectAllowed = "move";
}

/** Обработчики места, на которое можно бросить мудборд */
export function boardDropTarget(onBoard: (boardId: string) => void) {
  return {
    onDragOver: (event: DragEvent) => {
      if (Array.from(event.dataTransfer.types).includes(DRAG_TYPE)) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
      }
    },
    onDrop: (event: DragEvent) => {
      const boardId = event.dataTransfer.getData(DRAG_TYPE);
      if (boardId) {
        event.preventDefault();
        onBoard(boardId);
      }
    },
  };
}
