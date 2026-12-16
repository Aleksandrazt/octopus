import { Trash2 } from "lucide-react";

import { IconButton } from "@/components/ui/Button";
import { Confirm, Dialog } from "@/components/ui/Dialog";

import { useDeleteRoutine, useRoutines } from "./hooks";
import { describeSchedule, timeRange } from "./schedule";

interface RoutinesDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/** Список регулярных дел с расписанием; удаление убирает и будущие повторения */
export function RoutinesDialog({ open, onOpenChange }: RoutinesDialogProps) {
  const { data: routines = [], isPending } = useRoutines(open);
  const remove = useDeleteRoutine();

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Регулярные дела"
      description="Появляются в плане сами. Новое регулярное дело создаётся в конструкторе дня с отметкой «Повторять»."
      closeOnOutsideClick
    >
      <div className="w-[min(520px,86vw)]">
        {isPending ? <p className="text-sm text-faint">Загружаю…</p> : null}
        {!isPending && routines.length === 0 ? (
          <p className="text-sm text-faint">Регулярных дел пока нет.</p>
        ) : null}
        <ul className="flex flex-col gap-2">
          {routines.map((routine) => (
            <li
              key={routine.id}
              className="flex items-center gap-3 rounded-lg border border-line px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">{routine.title}</p>
                <p className="text-xs text-faint">
                  {describeSchedule(routine)}
                  {routine.startTime ? ` · ${timeRange(routine.startTime, routine.endTime)}` : ""}
                </p>
              </div>
              <Confirm
                trigger={
                  <IconButton label={`Удалить: ${routine.title}`}>
                    <Trash2 className="size-4" />
                  </IconButton>
                }
                title="Удалить регулярное дело?"
                description="Невыполненные повторения с сегодняшнего дня исчезнут из плана, сделанные останутся."
                confirmLabel="Удалить"
                onConfirm={() => remove.mutate(routine.id)}
              />
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}
