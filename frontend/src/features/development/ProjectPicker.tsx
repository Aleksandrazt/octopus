import { FolderGit2, FolderSearch, FolderX, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { Link, NavLink } from "react-router";

import { InlineNotice, StatePanel } from "@/components/ui/Notice";
import { cn } from "@/lib/cn";

import { useProjects } from "./hooks";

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
      <StatePanel icon={FolderX} tone="error" title="Репозиторий не найден">
        Возможно, его удалили. Выбери другой в списке.
      </StatePanel>
    );
  }
  const selected = projectId ? panel(projectId) : null;

  // Без репозиториев выбирать нечего: вместо пустой колонки — одно приглашение добавить
  if (projects.data && !items.length) {
    return (
      <StatePanel
        icon={FolderGit2}
        title="Репозиториев пока нет"
        className="flex-1"
        action={
          <Link
            to="/development/repos"
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-sm font-medium text-white hover:bg-accent/85"
          >
            <Plus className="size-4" /> Добавить репозиторий
          </Link>
        }
      >
        Добавь папку с кодом на вкладке «Репозитории», и здесь появятся её Git и наборы env.
      </StatePanel>
    );
  }

  return (
    <>
      <nav
        aria-label="Репозитории"
        className={cn(
          "w-full shrink-0 flex-col gap-0.5 overflow-y-auto border-line bg-sidebar/60 p-2 lg:w-60 lg:border-r",
          projectId ? "hidden lg:flex" : "flex",
        )}
      >
        {projects.isPending ? <p className="p-2 text-sm text-muted">Загрузка…</p> : null}
        {projects.isError ? (
          <InlineNotice className="m-1">{projects.error.message}</InlineNotice>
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
      <div className={cn("min-w-0 flex-1 overflow-y-auto", !projectId && "hidden lg:block")}>
        {selected ?? (
          <StatePanel icon={FolderSearch} title="Репозиторий не выбран">
            {emptyHint}
          </StatePanel>
        )}
      </div>
    </>
  );
}
