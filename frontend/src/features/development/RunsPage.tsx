import { format } from "date-fns";
import { ru } from "date-fns/locale/ru";
import { Rocket } from "lucide-react";
import { useState } from "react";
import { NavLink, useParams } from "react-router";

import { Select } from "@/components/ui/Field";
import { cn } from "@/lib/cn";

import { DevelopmentLayout } from "./DevelopmentLayout";
import { useProjects } from "./hooks";
import { RUN_FILTER_IDS, RUN_FILTERS, type RunFilterId } from "./runOptions";
import { RunStatusBadge } from "./RunStatusBadge";
import { useRuns } from "./runsHooks";
import { RunView } from "./RunView";

const ALL_PROJECTS = "";

/** Запуски разработки: журнал слева и ход выбранного запуска с решениями справа */
export function RunsPage() {
  const { runId } = useParams();
  const [filter, setFilter] = useState<RunFilterId>("all");
  const [projectId, setProjectId] = useState(ALL_PROJECTS);
  const projects = useProjects().data ?? [];
  const runs = useRuns({
    statuses: RUN_FILTERS[filter].statuses,
    projectId: projectId || undefined,
  });
  const projectName = (id: string) => projects.find((project) => project.id === id)?.name;

  return (
    <DevelopmentLayout>
      <div
        className={cn(
          "h-full w-full shrink-0 flex-col border-line md:w-80 md:border-r",
          runId ? "hidden md:flex" : "flex",
        )}
      >
        <div className="grid grid-cols-2 gap-2 border-b border-line p-3">
          <Select
            aria-label="Состояние"
            value={filter}
            onChange={(event) => setFilter(event.target.value as RunFilterId)}
          >
            {RUN_FILTER_IDS.map((id) => (
              <option key={id} value={id}>
                {RUN_FILTERS[id].label}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Репозиторий"
            value={projectId}
            onChange={(event) => setProjectId(event.target.value)}
          >
            <option value={ALL_PROJECTS}>Все репозитории</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {runs.isPending ? <p className="p-4 text-sm text-muted">Загрузка запусков…</p> : null}
          {runs.isError ? (
            <p role="alert" className="p-4 text-sm text-red-300">
              {runs.error.message}
            </p>
          ) : null}
          {runs.data && !runs.data.length ? (
            <p className="p-4 text-sm text-muted">
              Запусков нет. Передай задачу в разработку из её карточки на вкладке «Задачи».
            </p>
          ) : null}
          <ul aria-label="Запуски">
            {runs.data?.map((run) => (
              <li key={run.id}>
                <NavLink
                  to={`/development/runs/${run.id}`}
                  className={({ isActive }) =>
                    cn(
                      "flex flex-col gap-1 border-b border-line/60 px-3 py-2.5 transition-colors",
                      isActive ? "bg-raised" : "hover:bg-raised/50",
                    )
                  }
                >
                  <span className="text-sm leading-snug">
                    {run.title || `Задача #${run.taskId}`}
                  </span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-faint">
                    <RunStatusBadge status={run.status} />
                    <span className="tabular-nums">#{run.taskId}</span>
                    <span>{format(run.createdAt, "d MMM, HH:mm", { locale: ru })}</span>
                    {projectName(run.projectId) ? <span>{projectName(run.projectId)}</span> : null}
                  </span>
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className={cn("min-w-0 flex-1 overflow-y-auto", !runId && "hidden md:block")}>
        {runId ? (
          <RunView key={runId} runId={runId} />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-muted">
            <Rocket className="size-10 text-faint" />
            <p className="max-w-xs text-sm">
              Выбери запуск, чтобы увидеть ход работы и принять решение там, где оно нужно.
            </p>
          </div>
        )}
      </div>
    </DevelopmentLayout>
  );
}
