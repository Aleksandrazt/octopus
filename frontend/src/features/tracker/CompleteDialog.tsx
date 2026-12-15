import { useId, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Textarea } from "@/components/ui/Field";

import type { TrackedItem } from "./api";
import { useAddToDiary, useDiaryConnected, useUpdateItem } from "./hooks";
import type { TrackerShelf } from "./options";
import { RatingPicker } from "./RatingPicker";

interface CompleteDialogProps {
  readonly item: TrackedItem;
  readonly shelf: TrackerShelf;
  readonly onClose: () => void;
}

/**
 * Отметка «завершено»: здесь ставится оценка и пишутся мысли. Если дневник подключён,
 * можно сразу добавить запись о завершении
 */
export function CompleteDialog({ item, shelf, onClose }: CompleteDialogProps) {
  const [rating, setRating] = useState(item.rating);
  const [comment, setComment] = useState(item.comment ?? "");
  const ratingLabel = useId();
  const update = useUpdateItem(item.id);
  const addToDiary = useAddToDiary();
  const diaryConnected = useDiaryConnected();
  const verb = shelf.statuses.completed;
  const busy = update.isPending || addToDiary.isPending;

  const save = async (withDiary: boolean) => {
    await update.mutateAsync({
      status: "completed",
      rating,
      comment: comment.trim() || null,
    });
    toast.success(`${verb}: «${item.title}»`);
    onClose();
    if (withDiary) {
      await addToDiary.mutateAsync(item.id);
    }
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
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>Отмена</Button>
          <Button
            variant={diaryConnected ? "secondary" : "primary"}
            disabled={busy}
            onClick={() => void save(false).catch(() => undefined)}
          >
            Сохранить
          </Button>
          {diaryConnected ? (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => void save(true).catch(() => undefined)}
            >
              Сохранить и добавить в дневник
            </Button>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
