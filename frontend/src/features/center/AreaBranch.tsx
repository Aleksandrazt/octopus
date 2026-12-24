import { ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { cn } from "@/lib/cn";

import { pastedImages, type Area, type Task, type TaskKind } from "./api";
import { AreaIcon } from "./areas";
import { useAddTaskImages, useCreateTask, useRemoveTask, useUpdateTask } from "./hooks";
import { PendingImages } from "./TaskImages";
import type { AreaGroup } from "./tasks";
import { DRAG_TYPE, TaskRow } from "./TaskRow";
import { KIND_VIEWS } from "./kindViews";

interface AreaBranchProps {
  readonly group: AreaGroup;
  /** Записи под поиск и флажок «Показать сделанное» */
  readonly shown: ReadonlyArray<Task>;
  readonly kind: TaskKind;
  readonly areas: ReadonlyArray<Area>;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}

/** Ветка дерева: сервис со счётчиком открытых записей и, если развёрнут, его записи */
export function AreaBranch({ group, shown, kind, areas, expanded, onToggle }: AreaBranchProps) {
  const update = useUpdateTask();
  const remove = useRemoveTask();
  const create = useCreateTask();
  const [dropping, setDropping] = useState(false);
  const open = group.counts.total - group.counts.done;
  const place = (task: Task) => group.tasks.indexOf(task);
  const neighbour = (task: Task | undefined) => (task ? place(task) : null);
  const move = (id: string, changes: { area?: string; position?: number }) =>
    update.mutate({ id, changes });

  function removeWithUndo(task: Task) {
    const position = place(task);
    remove.mutate(task.id_, {
      onSuccess: () =>
        toast("Удалено", {
          description: task.text,
          action: {
            label: "Вернуть",
            onClick: () =>
              create.mutate(
                { kind, area: task.area, text: task.text, position },
                {
                  onSuccess: (id) =>
                    task.done ? update.mutate({ id, changes: { done: true } }) : undefined,
                },
              ),
          },
        }),
    });
  }

  return (
    <li>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
          event.preventDefault();
          setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(event) => {
          setDropping(false);
          const id = event.dataTransfer.getData(DRAG_TYPE);
          if (id) move(id, { area: group.area.area });
        }}
        className={cn(
          "flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm transition-colors hover:bg-raised/40",
          dropping && "bg-accent/10 ring-1 ring-accent ring-inset",
        )}
      >
        <ChevronRight
          aria-hidden
          className={cn("size-4 shrink-0 text-faint transition-transform", expanded && "rotate-90")}
        />
        <AreaIcon area={group.area.area} className="size-4 shrink-0 text-muted" />
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            group.counts.total ? "font-medium text-ink" : "text-muted",
          )}
        >
          {group.area.title}
        </span>
        {open ? (
          <span className="shrink-0 rounded-full bg-accent/20 px-2 py-0.5 text-xs font-medium text-ink">
            {open}
          </span>
        ) : null}
        {group.counts.total ? (
          <span className="w-12 shrink-0 text-right text-xs text-faint tabular-nums">
            {group.counts.done}/{group.counts.total}
          </span>
        ) : null}
      </button>
      {expanded ? (
        <div className="mr-3 mb-3 ml-6 border-l border-line pl-2">
          {shown.length ? (
            <ul aria-label={group.area.title} className="flex flex-col">
              {shown.map((task, index) => (
                <TaskRow
                  key={task.id_}
                  task={task}
                  areas={areas}
                  position={place(task)}
                  upTo={neighbour(shown[index - 1])}
                  downTo={neighbour(shown[index + 1])}
                  onChange={(changes) => update.mutate({ id: task.id_, changes })}
                  onRemove={() => removeWithUndo(task)}
                  onDropTask={(id, position) => move(id, { area: group.area.area, position })}
                />
              ))}
            </ul>
          ) : (
            <p className="px-2 py-1 text-xs text-faint">
              {group.counts.total ? "Всё сделано" : "Пока пусто"}
            </p>
          )}
          <AreaAdd kind={kind} area={group.area} />
        </div>
      ) : null}
    </li>
  );
}

/** Строка добавления в конец сервиса прямо в дереве */
function AreaAdd({ kind, area }: { readonly kind: TaskKind; readonly area: Area }) {
  const [text, setText] = useState("");
  const [shots, setShots] = useState<File[]>([]);
  const create = useCreateTask();
  const attach = useAddTaskImages();
  const addShots = (files: File[]) => setShots((current) => [...current, ...files]);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const value = text.trim();
        if (!value) return;
        create.mutate(
          { kind, area: area.area, text: value },
          {
            onSuccess: (id) => {
              if (shots.length) attach.mutate({ id, files: shots });
              setShots([]);
              setText("");
            },
          },
        );
      }}
      className="mt-1 flex flex-wrap items-center gap-1.5 px-1"
    >
      <Plus aria-hidden className="size-4 shrink-0 text-faint" />
      <input
        aria-label={`Добавить в «${area.title}»`}
        placeholder={`Добавить ${KIND_VIEWS[kind].noun}`}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onPaste={(event) => pastedImages(event, addShots)}
        className="h-7 min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-faint focus:outline-none"
      />
      <PendingImages
        files={shots}
        onRemove={(index) => setShots((current) => current.filter((_, at) => at !== index))}
      />
    </form>
  );
}
