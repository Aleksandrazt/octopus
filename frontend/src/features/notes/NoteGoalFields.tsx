import { Megaphone } from "lucide-react";
import { Link } from "react-router";

import { Button, buttonClassName, Field, Input, Select } from "@/components/ui";

import { GOAL_STATUSES, HORIZONS, type Note } from "./api";
import { useChangeNote, useDraftPost, useNotesFeatures } from "./hooks";
import { GOAL_STATUS_LABELS, HORIZON_LABELS } from "./options";

/** Значение из списка вариантов или undefined, если в поле что-то другое */
function oneOf<T extends string>(options: ReadonlyArray<T>, value: string): T | undefined {
  return options.find((option) => option === value);
}

/** Поля цели: состояние, горизонт и срок; каждое изменение сохраняется сразу */
export function GoalFields({ note }: { readonly note: Note }) {
  const change = useChangeNote(note.id);
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Состояние цели">
        {(control) => (
          <Select
            {...control}
            value={note.goalStatus ?? "active"}
            onChange={(event) =>
              change.mutate({ goalStatus: oneOf(GOAL_STATUSES, event.target.value) })
            }
          >
            {GOAL_STATUSES.map((status) => (
              <option key={status} value={status}>
                {GOAL_STATUS_LABELS[status]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="Горизонт">
        {(control) => (
          <Select
            {...control}
            value={note.horizon ?? ""}
            onChange={(event) =>
              change.mutate({ horizon: oneOf(HORIZONS, event.target.value) ?? null })
            }
          >
            <option value="">Не задан</option>
            {HORIZONS.map((horizon) => (
              <option key={horizon} value={horizon}>
                {HORIZON_LABELS[horizon]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="Срок">
        {(control) => (
          <Input
            {...control}
            type="date"
            value={note.targetDate ?? ""}
            onChange={(event) => change.mutate({ targetDate: event.target.value || null })}
          />
        )}
      </Field>
    </div>
  );
}

/**
 * Заготовка поста в «Публикациях». Есть — ссылка на неё; публикации не подключены —
 * кнопки нет совсем
 */
export function PostDraftButton({ note }: { readonly note: Note }) {
  const features = useNotesFeatures().data;
  const draft = useDraftPost(note.id);
  if (note.publicationId) {
    return (
      <Link to={`/publications/${note.publicationId}`} className={buttonClassName({})}>
        <Megaphone className="size-4" />
        Открыть заготовку поста
      </Link>
    );
  }
  if (!features?.publications) {
    return null;
  }
  return (
    <Button disabled={draft.isPending} onClick={() => draft.mutate()}>
      <Megaphone className="size-4" />
      Заготовка поста
    </Button>
  );
}
