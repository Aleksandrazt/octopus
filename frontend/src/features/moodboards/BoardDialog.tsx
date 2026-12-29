import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Slot } from "@/app/Slot";
import { Button, Dialog, Field, Input, REQUIRED, Textarea } from "@/components/ui";

import type { Board, BoardChanges } from "./api";
import { useFolderChoice } from "./folderChoice";
import { FolderField } from "./FolderField";
import { useUpdateBoard } from "./hooks";
import { BOARD_NOTES_MAX, BOARD_TITLE_MAX } from "./options";

const boardSchema = z.object({
  title: z.string().trim().min(1, REQUIRED).max(BOARD_TITLE_MAX, "Слишком длинное название"),
  madeOn: z.string(),
  notes: z.string().max(BOARD_NOTES_MAX, "Слишком длинные заметки"),
});

type BoardValues = z.infer<typeof boardSchema>;

/** Правка мудборда: название, папка, связь с трекером, дата и заметки */
export function BoardDialog({
  board,
  onClose,
}: {
  readonly board: Board;
  readonly onClose: () => void;
}) {
  const update = useUpdateBoard();
  const folder = useFolderChoice(board.folderId);
  const [trackerItemId, setTrackerItemId] = useState(board.trackerItemId);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<BoardValues>({
    resolver: zodResolver(boardSchema),
    defaultValues: { title: board.title, madeOn: board.madeOn ?? "", notes: board.notes },
  });
  const submit = handleSubmit(async ({ title, madeOn, notes }) => {
    try {
      const changes: BoardChanges = {
        title,
        notes,
        madeOn: madeOn || null,
        trackerItemId,
        folderId: await folder.resolve(),
      };
      await update.mutateAsync({ id: board.id, changes });
      onClose();
    } catch {
      // Уведомление об ошибке уже показала мутация; форма остаётся открытой для правки
    }
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Мудборд"
      description={board.title}
    >
      <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)} noValidate>
        <Field label="Название" required error={errors.title?.message}>
          {(control) => <Input {...control} {...register("title")} />}
        </Field>
        <FolderField choice={folder} />
        <Slot
          name="moodboardTrackerPicker"
          props={{ itemId: trackerItemId, onChange: setTrackerItemId }}
        />
        <Field label="Когда сделан">
          {(control) => <Input {...control} {...register("madeOn")} type="date" />}
        </Field>
        <Field label="Заметки" error={errors.notes?.message}>
          {(control) => (
            <Textarea
              {...control}
              {...register("notes")}
              rows={4}
              placeholder="Идея, промпт, цвета, детали"
            />
          )}
        </Field>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Отмена</Button>
          <Button type="submit" variant="primary" disabled={isSubmitting || !folder.ready}>
            Сохранить
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
