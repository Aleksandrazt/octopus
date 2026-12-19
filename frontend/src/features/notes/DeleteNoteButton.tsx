import { Trash2 } from "lucide-react";

import { Button, Confirm, IconButton } from "@/components/ui";

import type { Note } from "./api";
import { useDeleteNote } from "./hooks";
import { noteHeading } from "./options";

interface DeleteNoteButtonProps {
  readonly note: Note;
  /** Кнопка с видимой подписью «Удалить» вместо одной корзины, например в окне записи */
  readonly labelled?: boolean;
  /** Вызывается после удаления, например чтобы закрыть окно записи */
  readonly onDeleted?: () => void;
}

/** Корзина записи: удаляет её после окна подтверждения с названием записи */
export function DeleteNoteButton({ note, labelled = false, onDeleted }: DeleteNoteButtonProps) {
  const remove = useDeleteNote();
  const heading = noteHeading(note) || "Запись";
  const label = `Удалить: ${heading}`;
  const trigger = labelled ? (
    <Button size="sm" variant="ghost" title={label} aria-label={label} disabled={remove.isPending}>
      <Trash2 className="size-4" />
      Удалить
    </Button>
  ) : (
    <IconButton size="sm" label={label} disabled={remove.isPending}>
      <Trash2 className="size-3.5" />
    </IconButton>
  );
  return (
    <Confirm
      trigger={trigger}
      title="Удалить запись?"
      subject={heading}
      description="Запись и её шаги удалятся без возможности восстановления."
      confirmLabel="Удалить"
      onConfirm={() => remove.mutate(note.id, { onSuccess: onDeleted })}
    />
  );
}
