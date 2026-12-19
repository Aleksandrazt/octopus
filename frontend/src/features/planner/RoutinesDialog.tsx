import { Pencil, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";

import { Button, IconButton } from "@/components/ui/Button";
import { Confirm, Dialog } from "@/components/ui/Dialog";

import type { Routine } from "./api";
import { useDeleteRoutine, useRoutines, useUpdateRoutine } from "./hooks";
import { ItemFields } from "./ItemFields";
import { fromDraft, toDraft, validateItem, type ItemErrors } from "./itemForm";
import { describeSchedule, timeRange } from "./schedule";
import { ScheduleFields } from "./ScheduleFields";
import { scheduleOf, toSchedule } from "./scheduleForm";

interface RoutinesDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/** Список регулярных дел с расписанием: правка и удаление меняют будущие повторения */
export function RoutinesDialog({ open, onOpenChange }: RoutinesDialogProps) {
  const { data: routines = [], isPending } = useRoutines(open);
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Регулярные дела"
      description="Появляются в плане сами. Новое регулярное дело создаётся в конструкторе дня с отметкой «Повторять»."
      closeOnOutsideClick
    >
      <div>
        {isPending ? <p className="text-sm text-faint">Загружаю…</p> : null}
        {!isPending && routines.length === 0 ? (
          <p className="text-sm text-faint">Регулярных дел пока нет.</p>
        ) : null}
        <ul className="flex flex-col gap-2">
          {routines.map((routine) =>
            editing === routine.id ? (
              <RoutineEditor key={routine.id} routine={routine} onDone={() => setEditing(null)} />
            ) : (
              <RoutineRow
                key={routine.id}
                routine={routine}
                onEdit={() => setEditing(routine.id)}
              />
            ),
          )}
        </ul>
      </div>
    </Dialog>
  );
}

interface RoutineRowProps {
  readonly routine: Routine;
  readonly onEdit: () => void;
}

function RoutineRow({ routine, onEdit }: RoutineRowProps) {
  const remove = useDeleteRoutine();
  return (
    <li className="flex items-center gap-3 rounded-lg border border-line px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm">{routine.title}</p>
        <p className="text-xs text-faint">
          {describeSchedule(routine)}
          {routine.startTime ? ` · ${timeRange(routine.startTime, routine.endTime)}` : ""}
        </p>
      </div>
      <IconButton label={`Изменить: ${routine.title}`} onClick={onEdit}>
        <Pencil className="size-4" />
      </IconButton>
      <Confirm
        trigger={
          <IconButton label={`Удалить: ${routine.title}`}>
            <Trash2 className="size-4" />
          </IconButton>
        }
        title="Удалить регулярное дело?"
        subject={routine.title}
        description="Невыполненные повторения с сегодняшнего дня исчезнут из плана, сделанные останутся."
        confirmLabel="Удалить"
        onConfirm={() => remove.mutate(routine.id)}
      />
    </li>
  );
}

interface RoutineEditorProps {
  readonly routine: Routine;
  readonly onDone: () => void;
}

/** Правка названия, времени, заметки и расписания; день месяца и дата начала сохраняются */
function RoutineEditor({ routine, onDone }: RoutineEditorProps) {
  const [values, setValues] = useState(() => fromDraft(routine));
  const [schedule, setSchedule] = useState(() => scheduleOf(routine));
  const [errors, setErrors] = useState<ItemErrors>({});
  const update = useUpdateRoutine();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = validateItem(values);
    const parsed = toSchedule(schedule);
    setErrors(found);
    if (Object.keys(found).length > 0 || parsed === null) {
      return;
    }
    update.mutate(
      { id: routine.id, changes: { ...toDraft(values), ...parsed } },
      { onSuccess: onDone },
    );
  };

  return (
    <li className="rounded-lg border border-accent/60 p-3">
      <form
        onSubmit={submit}
        aria-label={`Правка: ${routine.title}`}
        className="flex flex-col gap-3"
        noValidate
      >
        <ItemFields
          values={values}
          errors={errors}
          onChange={(changes) => setValues((current) => ({ ...current, ...changes }))}
        />
        <ScheduleFields values={schedule} onChange={setSchedule} />
        <p className="text-xs text-faint">
          Невыполненные повторения с сегодняшнего дня пересоздадутся по новому расписанию.
        </p>
        <div className="flex justify-end gap-2">
          <Button onClick={onDone} disabled={update.isPending}>
            Отмена
          </Button>
          <Button type="submit" variant="primary" disabled={update.isPending}>
            Сохранить
          </Button>
        </div>
      </form>
    </li>
  );
}
