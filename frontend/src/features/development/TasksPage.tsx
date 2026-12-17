import { KeyRound, ListTodo, RefreshCw } from "lucide-react";
import { Link, useParams } from "react-router";

import { Button, IconButton } from "@/components/ui/Button";
import { StatePanel } from "@/components/ui/Notice";
import { cn } from "@/lib/cn";

import { BitrixSetupHint } from "./BitrixSetupHint";
import { DevelopmentLayout } from "./DevelopmentLayout";
import { useTaskFilters } from "./filters";
import { FolderList } from "./FolderList";
import { useProjects, useTaskBoard, useTaskMarks } from "./hooks";
import { STATUS_PRESETS } from "./options";
import { BITRIX_SETUP_TITLE, BitrixSetupIcon, isBitrixNotConfigured } from "./problems";
import { TaskDetails } from "./TaskDetails";
import { TaskList } from "./TaskList";

/** Задачи Битрикс24: папки проектов, список выбранной папки и карточка задачи */
export function TasksPage() {
  const { taskId } = useParams();
  const { filters, update, search } = useTaskFilters();
  const board = useTaskBoard({
    role: filters.role,
    statuses: STATUS_PRESETS[filters.preset].statuses,
    withDeadline: filters.deadline === "set",
  });
  const projects = useProjects().data ?? [];
  const { marks, failed: marksFailed } = useTaskMarks();
  const selectedId = taskId ? Number(taskId) : null;
  const refresh = (
    <IconButton
      label="Обновить задачи"
      onClick={() => void board.refetch()}
      disabled={board.isFetching}
    >
      <RefreshCw className={cn("size-4", board.isFetching && "animate-spin")} />
    </IconButton>
  );

  // Без вебхука папки и фильтры бессмысленны: вместо трёх пустых колонок одна подсказка
  if (isBitrixNotConfigured(board.error)) {
    return (
      <DevelopmentLayout actions={refresh}>
        <StatePanel
          icon={BitrixSetupIcon}
          title={BITRIX_SETUP_TITLE}
          className="flex-1"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Link
                to="/credentials"
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-sm font-medium text-white hover:bg-accent/85"
              >
                <KeyRound className="size-4" /> Открыть учётные данные
              </Link>
              <Button onClick={() => void board.refetch()} disabled={board.isFetching}>
                <RefreshCw className={cn("size-4", board.isFetching && "animate-spin")} />
                Проверить снова
              </Button>
            </div>
          }
        >
          <BitrixSetupHint />
        </StatePanel>
      </DevelopmentLayout>
    );
  }

  return (
    <DevelopmentLayout actions={refresh}>
      <FolderList
        className={selectedId ? "hidden xl:flex" : "hidden md:flex"}
        board={board.data}
        projects={projects}
        folder={filters.folder}
        onSelect={(folder) => update({ folder, tags: "" })}
      />
      <TaskList
        className={selectedId ? "hidden md:flex" : "flex"}
        board={board}
        projects={projects}
        marks={marks}
        marksFailed={marksFailed}
        filters={filters}
        onChange={update}
        selectedId={selectedId}
        search={search}
        folderSelectClassName={selectedId ? "xl:hidden" : "md:hidden"}
      />
      <div className={cn("min-w-0 flex-1 overflow-y-auto", !selectedId && "hidden md:block")}>
        {selectedId ? (
          <TaskDetails
            key={selectedId}
            taskId={selectedId}
            queue={marks.get(selectedId) ?? null}
            projects={projects}
            search={search}
          />
        ) : (
          <EmptyState />
        )}
      </div>
    </DevelopmentLayout>
  );
}

function EmptyState() {
  return (
    <StatePanel icon={ListTodo} title="Задача не выбрана">
      Выбери задачу, чтобы прочитать описание и комментарии и передать её в разработку.
    </StatePanel>
  );
}
