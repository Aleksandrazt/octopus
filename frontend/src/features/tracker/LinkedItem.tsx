import { useEffect } from "react";

import { Dialog, InlineNotice, LoadingNote } from "@/components/ui";

import { useItem } from "./hooks";
import { EditItemDialog } from "./ItemForm";
import { shelfOf, type ShelfId } from "./options";

interface LinkedItemProps {
  /** Источник публикации без «tracker:»: UUID позиции и, у повтора, номер раза — «<id>:1» */
  readonly id: string;
  /** Открытая полка; позиция с другой полки переключает на свою */
  readonly shelfId: ShelfId;
  readonly onShelf: (shelfId: ShelfId) => void;
  readonly onClose: () => void;
}

/**
 * Позиция, открытая по ссылке ?item= из другого раздела, например из публикации: окно
 * правки, а пока она грузится или если её уже нет — окно с пояснением. Если раз, о котором
 * публикация, уже прошлый, окно открывается на нём
 */
export function LinkedItem({ id, shelfId, onShelf, onClose }: LinkedItemProps) {
  // Ключ собирает item_source в publication_sync.py: первый раз — без номера
  const [itemId = id, passNumber = 0] = id.split(":");
  const { data: item, isPending, isError, error } = useItem(itemId);
  const close = (open: boolean) => !open && onClose();
  const itemShelf = item ? shelfOf(item.kind).id : null;
  // Ссылка не знает полку позиции: за окном правки должна быть её полка, а не полка по умолчанию
  useEffect(() => {
    if (itemShelf && itemShelf !== shelfId) {
      onShelf(itemShelf);
    }
  }, [itemShelf, shelfId, onShelf]);

  if (isPending || isError) {
    return (
      <Dialog open onOpenChange={close} title="Позиция трекера" closeOnOutsideClick>
        {isError ? (
          <InlineNotice>Не удалось открыть позицию: {error.message}</InlineNotice>
        ) : (
          <LoadingNote />
        )}
      </Dialog>
    );
  }
  return (
    <EditItemDialog
      shelf={shelfOf(item.kind)}
      item={item}
      open
      onOpenChange={close}
      initialPassId={item.passes[Number(passNumber)]?.id}
    />
  );
}
