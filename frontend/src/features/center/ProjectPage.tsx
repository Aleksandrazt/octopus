import { ArrowLeft, Bug, Layers, ListChecks, Pencil, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";

import { SECTIONS } from "@/app/sections";
import {
  Button,
  Confirm,
  Dialog,
  HeaderTabs,
  IconButton,
  InlineNotice,
  LoadingNote,
  SectionHeader,
} from "@/components/ui";

import type { Project, TaskKind } from "./api";
import { BoardContext, projectBoard } from "./board";
import { useDeleteProject, useProject, useRenameProject } from "./hooks";
import { NameForm } from "./NameForm";
import { ProjectAreas } from "./ProjectAreas";
import { TasksTab } from "./TasksTab";

const TAB_KINDS: Readonly<Partial<Record<string, TaskKind>>> = { plans: "plan", bugs: "bug" };

/** Проект: те же планы и баги, что в командном центре, но по своим частям */
export function ProjectPage() {
  const { projectId = "", tab = "plans" } = useParams();
  const kind = Object.hasOwn(TAB_KINDS, tab) ? TAB_KINDS[tab] : undefined;
  const home = `/projects/${projectId}`;
  if (!kind) return <Navigate replace to={home} />;
  return (
    <div className="flex h-full flex-col">
      <SectionHeader
        section={SECTIONS.projects}
        tabs={
          <HeaderTabs
            label="Вкладки проекта"
            tabs={[
              { to: `${home}/plans`, label: "Планы", icon: ListChecks, active: kind === "plan" },
              { to: `${home}/bugs`, label: "Баги", icon: Bug, active: kind === "bug" },
            ]}
          />
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-4 px-4 py-6 md:px-8">
          <Link
            to="/projects"
            className="inline-flex items-center gap-1.5 self-start text-sm text-muted hover:text-ink"
          >
            <ArrowLeft aria-hidden className="size-4" />
            Все проекты
          </Link>
          <ProjectContent key={projectId} projectId={projectId} kind={kind} />
        </div>
      </div>
    </div>
  );
}

function ProjectContent({
  projectId,
  kind,
}: {
  readonly projectId: string;
  readonly kind: TaskKind;
}) {
  const project = useProject(projectId);
  const board = useMemo(() => projectBoard(projectId), [projectId]);
  if (project.isError) {
    return <InlineNotice title="Проект не открылся">{project.error.message}</InlineNotice>;
  }
  if (!project.data) return <LoadingNote />;
  return (
    <BoardContext value={board}>
      <ProjectTitle project={project.data} />
      <TasksTab key={kind} roadmap={project.data} kind={kind} />
    </BoardContext>
  );
}

/** Название проекта с частями, переименованием и удалением */
function ProjectTitle({ project }: { readonly project: Project }) {
  const [dialog, setDialog] = useState<"name" | "areas" | null>(null);
  const rename = useRenameProject(project.id);
  const remove = useDeleteProject();
  const navigate = useNavigate();
  const close = () => setDialog(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="min-w-0 flex-1 text-xl font-semibold break-words">{project.name}</h1>
      <Button onClick={() => setDialog("areas")}>
        <Layers className="size-4" />
        Части
      </Button>
      <IconButton label="Переименовать проект" onClick={() => setDialog("name")}>
        <Pencil className="size-4" />
      </IconButton>
      <Confirm
        trigger={
          <IconButton label="Удалить проект">
            <Trash2 className="size-4" />
          </IconButton>
        }
        title="Удалить проект?"
        subject={project.name}
        description="Удалятся все его планы, баги и скриншоты. Вернуть их будет нельзя."
        confirmLabel="Удалить"
        onConfirm={() => remove.mutate(project.id, { onSuccess: () => void navigate("/projects") })}
      />
      {dialog === "name" ? (
        <Dialog open onOpenChange={close} title="Название проекта">
          <NameForm
            label="Название проекта"
            submitLabel="Сохранить"
            initial={project.name}
            pending={rename.isPending}
            onSubmit={(name) => rename.mutate(name, { onSuccess: close })}
          />
        </Dialog>
      ) : null}
      {dialog === "areas" ? (
        <Dialog
          open
          onOpenChange={close}
          title="Части проекта"
          description="По ним раскладываются планы и баги, например «Бэкенд» или «Дизайн»."
        >
          <ProjectAreas project={project} />
        </Dialog>
      ) : null}
    </div>
  );
}
