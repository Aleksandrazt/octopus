import type { UseQueryResult } from "@tanstack/react-query";
import { Flame, Search } from "lucide-react";
import { NavLink } from "react-router";

import { Select } from "@/components/ui/Field";
import { cn } from "@/lib/cn";

import { type BitrixTask, type Project, TASK_ROLES, type TaskBoard } from "./api";
import type { TaskFilters } from "./filters";
import {
  HIGH_PRIORITY,
  ROLE_LABELS,
  SORT_LABELS,
  STATUS_LABELS,
  STATUS_PRESET_IDS,
  STATUS_PRESETS,
  TASK_SORT_IDS,
} from "./options";
import { DeadlineBadge } from "./DeadlineBadge";
import { ALL_FOLDERS, filterTasks, folderKey, linkedProjects, sortTasks } from "./tasks";

interface TaskListProps {
  readonly className?: string;
  readonly board: UseQueryResult<TaskBoard>;
  readonly projects: ReadonlyArray<Project>;
  readonly filters: TaskFilters;
  readonly onChange: (changes: Partial<TaskFilters>) => void;
  readonly selectedId: number | null;
  /** Строка параметров адреса, чтобы переход к задаче сохранял фильтры */
  readonly search: string;
  /** Список проектов прячется там, где видны папки слева */
  readonly folderSelectClassName: string;
}

/** Колонка задач: фильтры роли, статуса и сортировки, поиск и строки задач */
export function TaskList({
  className,
  board,
  projects,
  filters,
  onChange,
  selectedId,
  search,
  folderSelectClassName,
}: TaskListProps) {
  const tasks = board.data
    ? sortTasks(filterTasks(board.data.items, filters.folder, filters.search), filters.sort)
    : [];
  const showStatus = STATUS_PRESETS[filters.preset].statuses.length !== 1;
  const showGroup = filters.folder === ALL_FOLDERS;
  const now = new Date();

  return (
    <div
      className={cn(
        "h-full w-full shrink-0 flex-col border-line md:w-80 md:border-r xl:w-96",
        className,
      )}
    >
      <div className="flex flex-col gap-2 border-b border-line p-3">
        <label className="flex h-8 items-center gap-2 rounded-md border border-line bg-canvas px-2.5 focus-within:border-accent">
          <Search className="size-4 text-faint" />
          <input
            value={filters.search}
            onChange={(event) => onChange({ search: event.target.value })}
            placeholder="Номер или название задачи"
            aria-label="Поиск задач"
            className="w-full bg-transparent text-sm outline-none placeholder:text-faint"
          />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <Select
            aria-label="Статус"
            value={filters.preset}
            onChange={(event) => onChange({ preset: event.target.value as TaskFilters["preset"] })}
          >
            {STATUS_PRESET_IDS.map((id) => (
              <option key={id} value={id}>
                {STATUS_PRESETS[id].label}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Роль"
            value={filters.role}
            onChange={(event) => onChange({ role: event.target.value as TaskFilters["role"] })}
          >
            {TASK_ROLES.map((role) => (
              <option key={role} value={role}>
                {ROLE_LABELS[role]}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Сортировка"
            value={filters.sort}
            onChange={(event) => onChange({ sort: event.target.value as TaskFilters["sort"] })}
          >
            {TASK_SORT_IDS.map((sort) => (
              <option key={sort} value={sort}>
                {SORT_LABELS[sort]}
              </option>
            ))}
          </Select>
          {/* Когда папок слева не видно, проект выбирается здесь */}
          <Select
            aria-label="Проект"
            className={folderSelectClassName}
            value={filters.folder}
            onChange={(event) => onChange({ folder: event.target.value })}
          >
            <option value={ALL_FOLDERS}>Все проекты</option>
            {board.data?.groups.map((group) => (
              <option key={folderKey(group.id)} value={folderKey(group.id)}>
                {group.name} ({group.count})
              </option>
            ))}
          </Select>
        </div>
      </div>
      {board.data?.truncated ? (
        <p className="border-b border-line bg-amber-950/40 px-3 py-2 text-xs text-amber-200">
          Задач больше 500 — показаны первые. Сузь выборку статусом или ролью.
        </p>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {board.isPending ? <p className="p-4 text-sm text-muted">Загрузка задач…</p> : null}
        {board.isError ? (
          <p role="alert" className="p-4 text-sm text-red-300">
            {board.error.message}
          </p>
        ) : null}
        {board.data && !tasks.length ? (
          <p className="p-4 text-sm text-muted">Задач по этим фильтрам нет.</p>
        ) : null}
        <ul aria-label="Задачи">
          {tasks.map((task) => (
            <li key={task.id}>
              <TaskRow
                task={task}
                active={task.id === selectedId}
                search={search}
                now={now}
                showStatus={showStatus}
                showGroup={showGroup}
                linked={linkedProjects(projects, task.groupId).length > 0}
              />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

interface TaskRowProps {
  readonly task: BitrixTask;
  readonly active: boolean;
  readonly search: string;
  readonly now: Date;
  readonly showStatus: boolean;
  readonly showGroup: boolean;
  readonly linked: boolean;
}

function TaskRow({ task, active, search, now, showStatus, showGroup, linked }: TaskRowProps) {
  const high = (task.priority ?? 0) >= HIGH_PRIORITY;
  return (
    <NavLink
      to={{ pathname: `/development/tasks/${task.id}`, search }}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex flex-col gap-1 border-b border-line/60 px-3 py-2.5 transition-colors",
        active ? "bg-raised" : "hover:bg-raised/50",
      )}
    >
      <span className="flex items-start gap-2">
        {high ? (
          <span role="img" aria-label="Высокий приоритет" className="mt-0.5 shrink-0">
            <Flame className="size-4 text-orange-400" />
          </span>
        ) : null}
        <span className="min-w-0 flex-1 text-sm leading-snug">{task.title}</span>
      </span>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-faint">
        <span className="tabular-nums">#{task.id}</span>
        <DeadlineBadge deadline={task.deadline} now={now} />
        {showStatus && task.status !== null ? (
          <span>{STATUS_LABELS[task.status] ?? `Статус ${task.status}`}</span>
        ) : null}
        {showGroup && task.groupName ? (
          <span className={cn("truncate", linked && "text-sky-300/80")}>{task.groupName}</span>
        ) : null}
      </span>
    </NavLink>
  );
}
