import type { TrackedItem } from "./api";
import { CompleteDialog } from "./CompleteDialog";
import { useItem } from "./hooks";
import { EditItemDialog } from "./ItemForm";
import { MediaPlayer } from "./MediaPlayer";
import type { TrackerShelf } from "./options";

/** Окно, которое открывает карточка: правка, просмотр файла или завершение */
export type ItemWindow =
  | { readonly kind: "edit"; readonly passId: string | null }
  | { readonly kind: "watch"; readonly mediaId: string }
  | { readonly kind: "complete" };

/** Позиция, чьё окно открыто, в том виде, в каком она была на карточке */
export interface OpenedItemState {
  readonly item: TrackedItem;
  readonly window: ItemWindow;
}

interface OpenedItemProps extends OpenedItemState {
  readonly shelf: TrackerShelf;
  readonly onClose: () => void;
}

/**
 * Окно позиции вне списка: карточка может пропасть, пока список перечитывается или если
 * после правки позиция не подходит под отбор, а окно остаётся открытым
 */
export function OpenedItem({ item: listed, window, shelf, onClose }: OpenedItemProps) {
  const { data: item = listed } = useItem(listed.id);
  switch (window.kind) {
    case "edit":
      return (
        <EditItemDialog
          shelf={shelf}
          item={item}
          initialPassId={window.passId}
          open
          onOpenChange={(open) => !open && onClose()}
        />
      );
    case "watch":
      return <MediaPlayer item={item} startId={window.mediaId} onClose={onClose} />;
    case "complete":
      return <CompleteDialog item={item} shelf={shelf} onClose={onClose} />;
  }
}
