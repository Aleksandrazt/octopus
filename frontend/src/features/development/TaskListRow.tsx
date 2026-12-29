import { Flame } from "lucide-react";
import { NavLink } from "react-router";

import { cn } from "@/lib/cn";

import { type BitrixTask, type TaskQueue } from "./api";
import { HIGH_PRIORITY, STATUS_LABELS } from "./options";
import { DeadlineBadge } from "./DeadlineBadge";
import { QueueBadge } from "./TaskQueue";

interface TaskRowProps {
  readonly task: BitrixTask;
  readonly queue: TaskQueue | null;
  readonly active: boolean;
  readonly search: string;
  readonly now: Date;
  readonly showStatus: boolean;
  readonly showGroup: boolean;
  readonly linked: boolean;
  /** Исполнитель, если это не владелец вебхука */
  readonly assignee?: string;
}

export function TaskRow({
  task,
  queue,
  active,
  search,
  now,
  showStatus,
  showGroup,
  linked,
  assignee,
}: TaskRowProps) {
  const high = (task.priority ?? 0) >= HIGH_PRIORITY;
  return (
    <NavLink
      to={{ pathname: `/development/tasks/${task.id}`, search }}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex flex-col gap-1 border-b border-line/60 px-3 py-2.5 transition-colors",
        active ? "bg-raised" : "hover:bg-raised/50",
        queue === "paused" && !active && "opacity-60",
      )}
    >
      <span className="flex items-start gap-2">
        {high ? (
          <span role="img" aria-label="Высокий приоритет" className="mt-0.5 shrink-0">
            <Flame className="size-4 text-warning" />
          </span>
        ) : null}
        <span className="min-w-0 flex-1 text-sm leading-snug">{task.title}</span>
      </span>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-faint">
        <span className="tabular-nums">#{task.id}</span>
        {queue ? <QueueBadge queue={queue} /> : null}
        <DeadlineBadge deadline={task.deadline} now={now} />
        {showStatus && task.status !== null ? (
          <span>{STATUS_LABELS[task.status] ?? `Статус ${task.status}`}</span>
        ) : null}
        {showGroup && task.groupName ? (
          <span className={cn("truncate", linked && "text-section-development/80")}>
            {task.groupName}
          </span>
        ) : null}
        {assignee ? <span>Исполнитель: {assignee}</span> : null}
        {task.tags.map((tag) => (
          <span key={tag} className="rounded bg-raised px-1.5 text-[11px] text-muted">
            {tag}
          </span>
        ))}
      </span>
    </NavLink>
  );
}
