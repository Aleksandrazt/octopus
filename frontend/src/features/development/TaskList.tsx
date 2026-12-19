import type { UseQueryResult } from "@tanstack/react-query";
import { CalendarClock, CloudOff, Inbox, Tag } from "lucide-react";

import { Button, ChoiceSelect, SearchInput, Select, StatePanel } from "@/components/ui";
import { cn } from "@/lib/cn";

import { type Project, TASK_ROLES, type TaskBoard, type TaskMarks } from "./api";
import { selectedTags, type TaskFilters, toggleTag } from "./filters";
import {
  ROLE_LABELS,
  SORT_LABELS,
  STATUS_PRESET_IDS,
  STATUS_PRESETS,
  TASK_SORT_IDS,
} from "./options";
import { TaskRow } from "./TaskListRow";
import {
  ALL_FOLDERS,
  filterTasks,
  folderKey,
  folderTags,
  linkedProjects,
  sortTasks,
} from "./tasks";

interface TaskListProps {
  readonly className?: string;
  readonly board: UseQueryResult<TaskBoard>;
  readonly projects: ReadonlyArray<Project>;
  /** Своя очередь: отмеченные «сейчас» и «дальше» идут первыми, на паузе — последними */
  readonly marks: TaskMarks;
  /** Отметки не загрузились: задачи идут в обычном порядке */
  readonly marksFailed: boolean;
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
  marks,
  marksFailed,
  filters,
  onChange,
  selectedId,
  search,
  folderSelectClassName,
}: TaskListProps) {
  const picked = selectedTags(filters);
  const tasks = board.data
    ? sortTasks(
        filterTasks(board.data.items, filters.folder, filters.search, picked),
        filters.sort,
        marks,
      )
    : [];
  // Теги видны только внутри проекта: у разных проектов они свои
  const tags =
    board.data && filters.folder !== ALL_FOLDERS
      ? folderTags(board.data.items, filters.folder)
      : [];
  const showStatus = STATUS_PRESETS[filters.preset].statuses.length !== 1;
  const showGroup = filters.folder === ALL_FOLDERS;
  const now = new Date();

  return (
    <div
      className={cn(
        "h-full w-full shrink-0 flex-col border-line lg:w-80 lg:border-r xl:w-96",
        className,
      )}
    >
      <div className="flex flex-col gap-2 border-b border-line p-3">
        <SearchInput
          value={filters.search}
          onValueChange={(value) => onChange({ search: value })}
          placeholder="Номер или название задачи"
          aria-label="Поиск задач"
        />
        <div className="grid grid-cols-2 gap-2">
          <ChoiceSelect
            aria-label="Статус"
            choices={STATUS_PRESET_IDS}
            label={(id) => STATUS_PRESETS[id].label}
            value={filters.preset}
            onChoose={(preset) => onChange({ preset })}
          />
          <ChoiceSelect
            aria-label="Роль"
            choices={TASK_ROLES}
            label={(role) => ROLE_LABELS[role]}
            value={filters.role}
            onChoose={(role) => onChange({ role })}
          />
          <ChoiceSelect
            aria-label="Сортировка"
            choices={TASK_SORT_IDS}
            label={(sort) => SORT_LABELS[sort]}
            value={filters.sort}
            onChoose={(sort) => onChange({ sort })}
          />
          {/* Когда папок слева не видно, проект выбирается здесь */}
          <Select
            aria-label="Проект"
            className={folderSelectClassName}
            value={filters.folder}
            onChange={(event) => onChange({ folder: event.target.value, tags: "" })}
          >
            <option value={ALL_FOLDERS}>Все проекты</option>
            {board.data?.groups.map((group) => (
              <option key={folderKey(group.id)} value={folderKey(group.id)}>
                {group.name} ({group.count})
              </option>
            ))}
          </Select>
        </div>
        <label className="flex w-fit cursor-pointer items-center gap-2 text-xs text-muted hover:text-ink">
          <input
            type="checkbox"
            className="accent-accent"
            checked={filters.deadline === "set"}
            onChange={(event) => onChange({ deadline: event.target.checked ? "set" : "any" })}
          />
          <CalendarClock className="size-3.5" /> Скрыть задачи без срока
        </label>
        {tags.length ? (
          <div role="group" aria-label="Теги проекта" className="flex flex-wrap gap-1.5">
            {tags.map((tag) => {
              const active = picked.includes(tag.name);
              return (
                <button
                  key={tag.name}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChange({ tags: toggleTag(filters, tag.name) })}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors",
                    active
                      ? "border-accent bg-accent/20 text-ink"
                      : "border-line text-muted hover:text-ink",
                  )}
                >
                  <Tag className="size-3" />
                  {tag.name}
                  <span className="tabular-nums text-faint">{tag.count}</span>
                </button>
              );
            })}
            {picked.length ? (
              <button
                type="button"
                onClick={() => onChange({ tags: "" })}
                className="px-1 text-xs text-faint hover:text-ink"
              >
                Сбросить теги
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {marksFailed ? (
        <p className="border-b border-line bg-amber-950/40 px-3 py-2 text-xs text-amber-200">
          Моя очередь не загрузилась — задачи показаны без отметок.
        </p>
      ) : null}
      {board.data?.truncated ? (
        <p className="border-b border-line bg-amber-950/40 px-3 py-2 text-xs text-amber-200">
          Задач больше 500 — показаны первые. Сузь выборку статусом или ролью.
        </p>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {board.isPending ? <p className="p-4 text-sm text-muted">Загрузка задач…</p> : null}
        {board.isError ? (
          <StatePanel
            icon={CloudOff}
            tone="error"
            title="Задачи не загрузились"
            action={
              <Button onClick={() => void board.refetch()} disabled={board.isFetching}>
                Повторить
              </Button>
            }
          >
            {board.error.message}
          </StatePanel>
        ) : null}
        {board.data && !tasks.length ? (
          <StatePanel icon={Inbox} title="Задач нет">
            Под эти фильтры ничего не подходит. Попробуй другой статус, роль, проект или теги.
          </StatePanel>
        ) : null}
        <ul aria-label="Задачи">
          {tasks.map((task) => (
            <li key={task.id}>
              <TaskRow
                task={task}
                queue={marks.get(task.id) ?? null}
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
