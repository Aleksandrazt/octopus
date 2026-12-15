import { useId, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Textarea } from "@/components/ui/Field";

import type { TrackedItem } from "./api";
import {
  useAddToDiary,
  useCreatePublicationDraft,
  useDiaryConnected,
  usePublicationsConnected,
  useUpdateItem,
} from "./hooks";
import type { TrackerShelf } from "./options";
import { RatingPicker } from "./RatingPicker";

interface CompleteDialogProps {
  readonly item: TrackedItem;
  readonly shelf: TrackerShelf;
  readonly onClose: () => void;
}

/**
 * Отметка «завершено»: здесь ставится оценка и пишутся мысли. Если подключены дневник
 * и публикации, можно сразу добавить запись в дневник и начать заготовку поста
 */
export function CompleteDialog({ item, shelf, onClose }: CompleteDialogProps) {
  const [rating, setRating] = useState(item.rating);
  const [comment, setComment] = useState(item.comment ?? "");
  const [withDiary, setWithDiary] = useState(true);
  const [withDraft, setWithDraft] = useState(false);
  const ratingLabel = useId();
  const update = useUpdateItem(item.id);
  const addToDiary = useAddToDiary();
  const createDraft = useCreatePublicationDraft();
  const diaryConnected = useDiaryConnected();
  const publicationsConnected = usePublicationsConnected();
  const verb = shelf.statuses.completed;
  const busy = update.isPending || addToDiary.isPending || createDraft.isPending;

  const save = async () => {
    await update.mutateAsync({
      status: "completed",
      rating,
      comment: comment.trim() || null,
    });
    toast.success(`${verb}: «${item.title}»`);
    onClose();
    // Заготовка и запись независимы: сбой одной не должен отменять другую
    await Promise.allSettled([
      diaryConnected && withDiary ? addToDiary.mutateAsync(item.id) : null,
      publicationsConnected && withDraft && !item.publicationId
        ? createDraft.mutateAsync(item.id)
        : null,
    ]);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`${verb}: ${item.title}`}
      description="Оценка и мысли сохранятся в карточке"
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <span id={ratingLabel} className="text-sm text-muted">
            Оценка
          </span>
          <RatingPicker value={rating} onChange={setRating} labelId={ratingLabel} />
        </div>
        <Field label="Мысли и впечатления">
          {(props) => (
            <Textarea
              {...props}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
            />
          )}
        </Field>
        {diaryConnected || (publicationsConnected && !item.publicationId) ? (
          <fieldset className="flex flex-col gap-2 text-sm">
            <legend className="sr-only">Что сделать ещё</legend>
            {diaryConnected ? (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={withDiary}
                  onChange={(event) => setWithDiary(event.target.checked)}
                />
                Добавить запись в дневник
              </label>
            ) : null}
            {publicationsConnected && !item.publicationId ? (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={withDraft}
                  onChange={(event) => setWithDraft(event.target.checked)}
                />
                Создать заготовку поста: мысли, сведения и кадры уйдут в «Публикации»
              </label>
            ) : null}
          </fieldset>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>Отмена</Button>
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => void save().catch(() => undefined)}
          >
            Сохранить
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
