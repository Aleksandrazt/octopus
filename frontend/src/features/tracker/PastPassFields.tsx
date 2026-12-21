import { BookHeart, FilePen } from "lucide-react";
import { useForm } from "react-hook-form";
import { Link } from "react-router";

import type { TrackedItem, TrackedPass } from "./api";
import { ItemFields } from "./ItemFields";
import { type FormValues, toFormValues } from "./itemValues";
import type { TrackerShelf } from "./options";

interface PastPassFieldsProps {
  readonly shelf: TrackerShelf;
  /** Позиция с полями выбранного раза */
  readonly shown: TrackedItem;
  readonly pass: TrackedPass;
}

/**
 * Поля прошлого раза в той же форме, что и нынешние, но только для просмотра:
 * их нельзя ни изменить, ни сохранить. Ниже — запись дневника и пост того раза
 */
export function PastPassFields({ shelf, shown, pass }: PastPassFieldsProps) {
  const form = useForm<FormValues>({ defaultValues: toFormValues(shown) });
  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-muted">Прошлый раз — только просмотр</p>
      <fieldset disabled className="flex flex-col gap-4 opacity-60">
        <ItemFields shelf={shelf} form={form} images={null} />
      </fieldset>
      {pass.diaryEntryId || pass.publicationId ? (
        <p className="flex flex-wrap items-center gap-3 text-xs text-muted">
          {pass.diaryEntryId ? (
            <span className="inline-flex items-center gap-1">
              <BookHeart className="size-3.5 text-danger" />
              Есть запись в дневнике
            </span>
          ) : null}
          {pass.publicationId ? (
            <Link
              to={`/publications/${pass.publicationId}`}
              className="inline-flex items-center gap-1 text-rating hover:underline"
            >
              <FilePen className="size-3.5" />
              Пост этого раза
            </Link>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
