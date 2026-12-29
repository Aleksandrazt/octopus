import { format, isSameDay } from "date-fns";
import { ru } from "date-fns/locale/ru";
import { type DragEvent, type ReactNode, useState } from "react";

import { Collapsible } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatDay, toIsoDate } from "@/lib/dates";

import type { BitrixTask, TaskDays } from "./api";
import { useSetTaskDay, useTaskMarks } from "./hooks";
import { TaskRow } from "./TaskListRow";
import { sortTasks } from "./tasks";
import { otherAssignee, type PoolGroup, type WeekBoard } from "./weekBoard";

/** Тип данных перетаскивания: номер задачи Битрикс24 */
const DRAG_TYPE = "application/x-octopus-bitrix-task";

const shortDay = (date: Date) => format(date, "EEEEEE, d MMM", { locale: ru });

/** Ширина колонок: пять рабочих дней и показанные выходные */
const COLUMN_CLASSES: Readonly<Record<number, string>> = {
  5: "lg:grid-cols-5",
  6: "lg:grid-cols-6",
  7: "lg:grid-cols-7",
};

interface WeekColumnsProps {
  readonly board: WeekBoard;
  readonly days: TaskDays;
  readonly ownerId: number;
  readonly now: Date;
}

/**
 * Дни недели и задачи без дня. Задачу переносят мышью или списком «День» на карточке: он
 * работает с клавиатуры и на телефоне. Перенос меняет только раскладку Octopus
 */
export function WeekColumns({ board, days, ownerId, now }: WeekColumnsProps) {
  const setDay = useSetTaskDay();
  const move = (taskId: number, day: string | null) => {
    if ((days.get(taskId) ?? null) !== day) setDay.mutate({ taskId, day });
  };
  const cards = (tasks: ReadonlyArray<BitrixTask>) => (
    <TaskCards tasks={tasks} board={board} days={days} ownerId={ownerId} now={now} onMove={move} />
  );
  return (
    <>
      <div className={cn("grid grid-cols-1 gap-3", COLUMN_CLASSES[board.columns.length])}>
        {board.columns.map(({ day, date, tasks }) => (
          <DropZone
            key={day}
            label={formatDay(date, now)}
            onDropTask={(taskId) => move(taskId, day)}
            className="min-h-24 rounded-xl border border-line bg-panel/60 p-2 lg:min-h-48"
          >
            <h2
              className={cn(
                "mb-2 px-1 text-sm font-medium",
                isSameDay(date, now) ? "text-accent" : "text-muted",
              )}
            >
              {shortDay(date)}
            </h2>
            {cards(tasks)}
          </DropZone>
        ))}
      </div>
      <DropZone
        label="Без дня"
        onDropTask={(taskId) => move(taskId, null)}
        className="flex flex-col gap-4 rounded-xl"
      >
        {board.pool.length === 0 ? (
          <p className="py-4 text-center text-sm text-faint">Все задачи разложены по дням</p>
        ) : null}
        {board.pool.map((group) => (
          <PoolSection key={group.key} group={group}>
            {cards(group.tasks)}
          </PoolSection>
        ))}
      </DropZone>
    </>
  );
}

interface DropZoneProps {
  readonly label: string;
  readonly className: string;
  readonly onDropTask: (taskId: number) => void;
  readonly children: ReactNode;
}

/** Место, куда можно бросить задачу; чужие перетаскивания, например файлы, не принимает */
function DropZone({ label, className, onDropTask, children }: DropZoneProps) {
  const [over, setOver] = useState(false);

  function onDrop(event: DragEvent) {
    setOver(false);
    const taskId = Number(event.dataTransfer.getData(DRAG_TYPE));
    if (!taskId) return;
    event.preventDefault();
    onDropTask(taskId);
  }

  return (
    <section
      aria-label={label}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={(event) => {
        // Переход на карточку внутри колонки — ещё не уход из неё
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={onDrop}
      className={cn("min-w-0", className, over && "ring-2 ring-accent")}
    >
      {children}
    </section>
  );
}

function PoolSection({ group, children }: { group: PoolGroup; children: ReactNode }) {
  const [open, setOpen] = useState(!group.backlog);
  return (
    <Collapsible
      title={group.title}
      summary={group.tasks.length}
      open={open}
      onToggle={() => setOpen(!open)}
    >
      {children}
    </Collapsible>
  );
}

interface TaskCardsProps {
  readonly tasks: ReadonlyArray<BitrixTask>;
  readonly board: WeekBoard;
  readonly days: TaskDays;
  readonly ownerId: number;
  readonly now: Date;
  readonly onMove: (taskId: number, day: string | null) => void;
}

function TaskCards({ tasks, board, days, ownerId, now, onMove }: TaskCardsProps) {
  const { marks } = useTaskMarks();
  const choices = board.choices.map(({ title, days: dates }) => ({
    title,
    options: dates.map((date) => ({ day: toIsoDate(date), label: shortDay(date) })),
  }));
  const known = new Set(choices.flatMap(({ options }) => options.map(({ day }) => day)));
  return (
    <ul className="flex flex-col gap-2">
      {sortTasks(tasks, "deadline", marks).map((task) => {
        const own = days.get(task.id) ?? "";
        const byDeadline = task.deadline !== null && !board.overdue.has(task.id);
        return (
          <li
            key={task.id}
            aria-label={task.title}
            draggable
            onDragStart={(event) => {
              event.dataTransfer.setData(DRAG_TYPE, String(task.id));
              event.dataTransfer.effectAllowed = "move";
            }}
            className="cursor-grab overflow-hidden rounded-lg border border-line bg-panel break-words"
          >
            <TaskRow
              task={task}
              queue={marks.get(task.id) ?? null}
              active={false}
              search=""
              now={now}
              showStatus
              showGroup
              linked={false}
              assignee={otherAssignee(task, ownerId)}
            />
            <select
              aria-label="День"
              value={known.has(own) ? own : ""}
              onChange={(event) => onMove(task.id, event.target.value || null)}
              className="h-7 w-full bg-transparent px-3 text-xs text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            >
              <option value="">{byDeadline ? "По сроку" : "Без дня"}</option>
              {choices.map(({ title, options }) => (
                <optgroup key={title} label={title}>
                  {options.map(({ day, label }) => (
                    <option key={day} value={day}>
                      {label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </li>
        );
      })}
    </ul>
  );
}
