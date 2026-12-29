import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Slot } from "@/app/Slot";
import { Button, Dialog, Field, Input, REQUIRED, Textarea } from "@/components/ui";

import type { Folder } from "./api";
import { useCreateFolder, useUpdateFolder } from "./hooks";
import { FOLDER_DESCRIPTION_MAX, FOLDER_TITLE_MAX } from "./options";

const folderSchema = z.object({
  title: z.string().trim().min(1, REQUIRED).max(FOLDER_TITLE_MAX, "Слишком длинное название"),
  description: z.string().max(FOLDER_DESCRIPTION_MAX, "Слишком длинное описание"),
});

type FolderValues = z.infer<typeof folderSchema>;

interface FolderDialogProps {
  /** Папка для правки; без неё окно создаёт новую */
  readonly folder?: Folder;
  readonly onClose: () => void;
}

/** Название, описание и связь папки с трекером: создание и правка */
export function FolderDialog({ folder, onClose }: FolderDialogProps) {
  const create = useCreateFolder();
  const update = useUpdateFolder();
  const [trackerItemId, setTrackerItemId] = useState(folder?.trackerItemId ?? null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FolderValues>({
    resolver: zodResolver(folderSchema),
    defaultValues: { title: folder?.title ?? "", description: folder?.description ?? "" },
  });
  const submit = handleSubmit(async (values) => {
    const draft = { ...values, trackerItemId };
    try {
      await (folder ? update.mutateAsync({ id: folder.id, draft }) : create.mutateAsync(draft));
      onClose();
    } catch {
      // Уведомление об ошибке уже показала мутация; форма остаётся открытой для правки
    }
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={folder ? "Папка" : "Новая папка"}
      description={folder?.title}
    >
      <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)} noValidate>
        <Field label="Название" required error={errors.title?.message}>
          {(control) => (
            <Input {...control} {...register("title")} placeholder="Достоевский" autoFocus />
          )}
        </Field>
        <Field label="Описание" error={errors.description?.message}>
          {(control) => (
            <Textarea
              {...control}
              {...register("description")}
              rows={3}
              placeholder="Что объединяет эти мудборды"
            />
          )}
        </Field>
        <Slot
          name="moodboardTrackerPicker"
          props={{ itemId: trackerItemId, onChange: setTrackerItemId }}
        />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Отмена</Button>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {folder ? "Сохранить" : "Создать"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
