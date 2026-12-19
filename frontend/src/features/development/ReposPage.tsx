import { FolderGit2, GitBranch, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { Button, IconButton } from "@/components/ui/Button";
import { Confirm } from "@/components/ui/Dialog";
import { InlineNotice, StatePanel } from "@/components/ui/Notice";

import type { Project } from "./api";
import { DevelopmentLayout } from "./DevelopmentLayout";
import { useDeleteProject, useProjects } from "./hooks";
import { ProjectDialog } from "./ProjectDialog";

/** Репозитории с кодом и их связи с проектами Битрикс24 */
export function ReposPage() {
  const projects = useProjects();
  const remove = useDeleteProject();
  // undefined — окно закрыто, null — новый репозиторий
  const [editing, setEditing] = useState<Project | null | undefined>(undefined);

  return (
    <DevelopmentLayout
      actions={
        <Button
          variant="primary"
          aria-label="Добавить репозиторий"
          onClick={() => setEditing(null)}
        >
          <Plus className="size-4" />
          {/* Рядом с вкладками подпись помещается только на широком экране */}
          <span className="hidden lg:inline">Добавить репозиторий</span>
        </Button>
      }
    >
      <div className="min-w-0 flex-1 overflow-y-auto p-4 md:p-6">
        <p className="mb-4 max-w-2xl text-sm text-muted">
          Свяжи папку с кодом с проектами Битрикс24: задачи этих проектов сразу предложат нужный
          репозиторий. Один репозиторий может вести несколько проектов, а проект — несколько
          репозиториев.
        </p>
        {projects.isPending ? <p className="text-sm text-muted">Загрузка репозиториев…</p> : null}
        {projects.isError ? <InlineNotice>{projects.error.message}</InlineNotice> : null}
        {projects.data && !projects.data.length ? (
          <StatePanel
            icon={FolderGit2}
            title="Репозиториев пока нет"
            className="h-auto rounded-lg border border-dashed border-line py-10"
            action={
              <Button variant="primary" onClick={() => setEditing(null)}>
                <Plus className="size-4" /> Добавить репозиторий
              </Button>
            }
          >
            Добавь папку с кодом, чтобы смотреть Git, хранить наборы env и запускать разработку.
          </StatePanel>
        ) : null}
        <ul aria-label="Репозитории" className="grid gap-3 lg:grid-cols-2">
          {projects.data?.map((project) => (
            <li
              key={project.id}
              className="flex flex-col gap-2 rounded-lg border border-line bg-panel p-4"
            >
              <div className="flex items-start gap-2">
                <FolderGit2 className="mt-0.5 size-4 shrink-0 text-section-development" />
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-sm font-medium">{project.name}</h2>
                  <p className="truncate font-mono text-xs text-muted">{project.localPath}</p>
                </div>
                <IconButton label={`Изменить ${project.name}`} onClick={() => setEditing(project)}>
                  <Pencil className="size-4" />
                </IconButton>
                <Confirm
                  trigger={
                    <IconButton label={`Удалить ${project.name}`}>
                      <Trash2 className="size-4" />
                    </IconButton>
                  }
                  title="Удалить репозиторий?"
                  subject={project.name}
                  description="Запись и связи с проектами Битрикс24 удалятся из приложения. Папка с кодом на диске не меняется."
                  confirmLabel="Удалить"
                  onConfirm={() => remove.mutate(project.id)}
                />
              </div>
              <p className="flex items-center gap-1.5 text-xs text-muted">
                <GitBranch className="size-3.5" /> {project.defaultBranch}
                {project.repository ? (
                  <span className="truncate text-faint">· {project.repository}</span>
                ) : null}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {project.bitrixGroups.length ? (
                  project.bitrixGroups.map((group) => (
                    <span
                      key={group.id}
                      className="rounded-full border border-section-development/30 bg-section-development/10 px-2 py-0.5 text-xs text-section-development"
                    >
                      {group.name || `Проект ${group.id}`}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-faint">Не связан с проектами Битрикс24</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
      {editing !== undefined ? (
        <ProjectDialog project={editing} onClose={() => setEditing(undefined)} />
      ) : null}
    </DevelopmentLayout>
  );
}
