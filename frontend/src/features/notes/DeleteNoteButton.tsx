import { Trash2 } from "lucide-react";

import { type ButtonSize, Confirm, IconButton } from "@/components/ui";

import type { Note } from "./api";
import { useDeleteNote } from "./hooks";
import { noteHeading } from "./options";

interface DeleteNoteButtonProps {
  readonly note: Note;
  /** sm — в карточке списка, md — в окне записи рядом с обычными кнопками */
  readonly size?: ButtonSize;
  /** Вызывается после удаления, например чтобы закрыть окно записи */
  readonly onDeleted?: () => void;
}

/** Корзина записи: удаляет её после окна подтверждения с названием записи */
export function DeleteNoteButton({ note, size = "sm", onDeleted }: DeleteNoteButtonProps) {
  const remove = useDeleteNote();
  const heading = noteHeading(note) || "Запись";
  return (
    <Confirm
      trigger={
        <IconButton size={size} label={`Удалить: ${heading}`} disabled={remove.isPending}>
          <Trash2 className={size === "sm" ? "size-3.5" : "size-4"} />
        </IconButton>
      }
      title="Удалить запись?"
      subject={heading}
      description="Запись и её шаги удалятся без возможности восстановления."
      confirmLabel="Удалить"
      onConfirm={() => remove.mutate(note.id, { onSuccess: onDeleted })}
    />
  );
}
