import { FolderGit2 } from "lucide-react";
import type { ReactNode } from "react";
import { Link, NavLink } from "react-router";

import { cn } from "@/lib/cn";

import { useProjects } from "./hooks";

const HINT = "flex h-full items-center justify-center p-6 text-center text-sm text-muted";

interface ProjectPickerProps {
  /** Начало адреса вкладки: /development/git или /development/env */
  readonly basePath: string;
  readonly projectId: string | undefined;
  /** Содержимое для выбранного репозитория */
  readonly children: (projectId: string) => ReactNode;
  readonly emptyHint: string;
}

/** Список репозиториев слева и содержимое выбранного справа */
export function ProjectPicker({ basePath, projectId, children, emptyHint }: ProjectPickerProps) {
  const projects = useProjects();
  const items = projects.data ?? [];

  /**
   * Панель открывается только для известного репозитория: ссылка могла остаться
   * от удалённого, и задачи Worker для него запускать незачем. Если список не
   * загрузился, панель открывается как есть и сама покажет ошибку.
   */
  function panel(id: string): ReactNode {
    if (projects.isError || items.some((project) => project.id === id)) return children(id);
    if (projects.isPending) return <span />;
    return (
      <p role="alert" className={HINT}>
        Репозиторий не найден. Выбери другой в списке.
      </p>
    );
  }
  const selected = projectId ? panel(projectId) : null;

  return (
    <>
      <nav
        aria-label="Репозитории"
        className={cn(
          "w-full shrink-0 flex-col gap-0.5 overflow-y-auto border-line bg-sidebar/60 p-2 md:w-60 md:border-r",
          projectId ? "hidden md:flex" : "flex",
        )}
      >
        {projects.isPending ? <p className="p-2 text-sm text-muted">Загрузка…</p> : null}
        {projects.isError ? (
          <p role="alert" className="p-2 text-sm text-red-300">
            {projects.error.message}
          </p>
        ) : null}
        {projects.data && !items.length ? (
          <p className="p-2 text-sm text-faint">
            Репозиториев нет.{" "}
            <Link to="/development/repos" className="text-accent hover:underline">
              Добавить
            </Link>
          </p>
        ) : null}
        {items.map((project) => (
          <NavLink
            key={project.id}
            to={`${basePath}/${project.id}`}
            className={({ isActive }) =>
              cn(
                "flex items-start gap-2 rounded-md px-2 py-1.5 text-sm transition-colors",
                isActive ? "bg-raised text-ink" : "text-muted hover:bg-raised/60 hover:text-ink",
              )
            }
          >
            <FolderGit2 className="mt-0.5 size-4 shrink-0 text-sky-300" />
            <span className="min-w-0">
              <span className="block truncate">{project.name}</span>
              <span className="block truncate font-mono text-xs text-faint">
                {project.localPath}
              </span>
            </span>
          </NavLink>
        ))}
      </nav>
      <div className={cn("min-w-0 flex-1 overflow-y-auto", !projectId && "hidden md:block")}>
        {selected ?? <p className={HINT}>{emptyHint}</p>}
      </div>
    </>
  );
}
