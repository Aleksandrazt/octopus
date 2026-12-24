import { FolderKanban, Plus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";

import { SECTIONS } from "@/app/sections";
import {
  ActionButton,
  Dialog,
  FOCUS_RING,
  InlineNotice,
  LoadingNote,
  SectionHeader,
} from "@/components/ui";
import { cn } from "@/lib/cn";

import type { Progress, TaskKind } from "./api";
import { useCreateProject, useProjects, useRoadmap } from "./hooks";
import { NameForm } from "./NameForm";
import { countTasks } from "./tasks";

/** Раздел «Проекты»: «Осьминог» и свои проекты с числом открытых планов и багов */
export function ProjectsPage() {
  const [creating, setCreating] = useState(false);
  return (
    <div className="flex h-full flex-col">
      <SectionHeader
        section={SECTIONS.projects}
        actions={
          <ActionButton
            variant="primary"
            icon={Plus}
            label="Новый проект"
            onClick={() => setCreating(true)}
          />
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl px-4 py-6 md:px-8">
          <ProjectList />
        </div>
      </div>
      {creating ? <CreateProjectDialog onClose={() => setCreating(false)} /> : null}
    </div>
  );
}

function ProjectList() {
  const projects = useProjects();
  if (projects.isError) {
    return <InlineNotice title="Проекты не загрузились">{projects.error.message}</InlineNotice>;
  }
  if (!projects.data) return <LoadingNote />;
  return (
    <ul aria-label="Проекты" className="grid gap-3 sm:grid-cols-2">
      <OctopusCard />
      {projects.data.map((project) => (
        <ProjectCard
          key={project.id}
          to={`/projects/${project.id}`}
          name={project.name}
          summary={progressText(project.plans, project.bugs)}
        />
      ))}
    </ul>
  );
}

/** Сам «Осьминог»: его планы и баги живут в командном центре */
function OctopusCard() {
  const roadmap = useRoadmap();
  const progressOf = (kind: TaskKind) =>
    countTasks(roadmap.data?.tasks.filter((task) => task.kind === kind) ?? []);
  const missing = roadmap.isError ? "Планы не загрузились" : "Загрузка…";
  return (
    <ProjectCard
      to="/center/plans"
      name="Осьминог"
      summary={roadmap.data ? progressText(progressOf("plan"), progressOf("bug")) : missing}
    />
  );
}

const progressText = (plans: Progress, bugs: Progress) =>
  `Планы: ${plans.done} из ${plans.total} · Открытых багов: ${bugs.total - bugs.done}`;

interface ProjectCardProps {
  readonly to: string;
  readonly name: string;
  readonly summary: string;
}

function ProjectCard({ to, name, summary }: ProjectCardProps) {
  return (
    <li>
      <Link
        to={to}
        className={cn(
          "flex h-full items-start gap-3 rounded-xl border border-line bg-panel p-4 shadow-sm shadow-black/20 transition hover:border-faint hover:bg-raised",
          FOCUS_RING,
        )}
      >
        <FolderKanban aria-hidden className="mt-0.5 size-5 shrink-0 text-section-projects" />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="font-medium break-words text-ink">{name}</span>
          <span className="text-sm text-muted">{summary}</span>
        </span>
      </Link>
    </li>
  );
}

function CreateProjectDialog({ onClose }: { readonly onClose: () => void }) {
  const create = useCreateProject();
  const navigate = useNavigate();
  return (
    <Dialog open onOpenChange={onClose} title="Новый проект">
      <NameForm
        label="Название проекта"
        submitLabel="Создать"
        pending={create.isPending}
        onSubmit={(name) =>
          create.mutate(name, { onSuccess: (id) => void navigate(`/projects/${id}`) })
        }
      />
    </Dialog>
  );
}
