import { ListTodo, RefreshCw } from "lucide-react";
import { useParams } from "react-router";

import { IconButton } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

import { DevelopmentLayout } from "./DevelopmentLayout";
import { useTaskFilters } from "./filters";
import { FolderList } from "./FolderList";
import { useProjects, useTaskBoard } from "./hooks";
import { STATUS_PRESETS } from "./options";
import { TaskDetails } from "./TaskDetails";
import { TaskList } from "./TaskList";

/** Задачи Битрикс24: папки проектов, список выбранной папки и карточка задачи */
export function TasksPage() {
  const { taskId } = useParams();
  const { filters, update, search } = useTaskFilters();
  const board = useTaskBoard({
    role: filters.role,
    statuses: STATUS_PRESETS[filters.preset].statuses,
  });
  const projects = useProjects().data ?? [];
  const selectedId = taskId ? Number(taskId) : null;

  return (
    <DevelopmentLayout
      actions={
        <IconButton
          label="Обновить задачи"
          onClick={() => void board.refetch()}
          disabled={board.isFetching}
        >
          <RefreshCw className={cn("size-4", board.isFetching && "animate-spin")} />
        </IconButton>
      }
    >
      <FolderList
        className={selectedId ? "hidden xl:flex" : "hidden md:flex"}
        board={board.data}
        projects={projects}
        folder={filters.folder}
        onSelect={(folder) => update({ folder })}
      />
      <TaskList
        className={selectedId ? "hidden md:flex" : "flex"}
        board={board}
        projects={projects}
        filters={filters}
        onChange={update}
        selectedId={selectedId}
        search={search}
        folderSelectClassName={selectedId ? "xl:hidden" : "md:hidden"}
      />
      <div className={cn("min-w-0 flex-1 overflow-y-auto", !selectedId && "hidden md:block")}>
        {selectedId ? (
          <TaskDetails key={selectedId} taskId={selectedId} projects={projects} search={search} />
        ) : (
          <EmptyState />
        )}
      </div>
    </DevelopmentLayout>
  );
}

function EmptyState() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-muted">
      <ListTodo className="size-10 text-faint" />
      <p className="max-w-xs text-sm">
        Выбери задачу, чтобы прочитать описание и комментарии и передать её в разработку.
      </p>
    </div>
  );
}
