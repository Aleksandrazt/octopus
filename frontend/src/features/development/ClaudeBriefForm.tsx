import { ClipboardCopy } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Field, Select, Textarea } from "@/components/ui/Field";
import { copyText } from "@/lib/clipboard";
import { errorText } from "@/lib/errors";

import type { BitrixTask, Project, TaskComment } from "./api";
import { buildClaudeBrief, hasBriefContent } from "./claudeBrief";
import { linkedProjects } from "./tasks";

/** Значение списка репозиториев «не указывать» */
const NO_PROJECT = "";

interface ClaudeBriefFormProps {
  readonly task: BitrixTask;
  readonly projects: ReadonlyArray<Project>;
  readonly includeDescription: boolean;
  readonly comments: ReadonlyArray<TaskComment>;
}

/** Сборка текста задачи для Claude: репозиторий, свои указания и выбранный контекст */
export function ClaudeBriefForm({
  task,
  projects,
  includeDescription,
  comments,
}: ClaudeBriefFormProps) {
  const linked = linkedProjects(projects, task.groupId);
  const others = projects.filter((project) => !linked.includes(project));
  // null — выбор ещё не трогали: подставляем первый связанный репозиторий
  const [projectId, setProjectId] = useState<string | null>(null);
  const [instructions, setInstructions] = useState("");
  const chosen = projectId ?? linked[0]?.id ?? NO_PROJECT;
  const input = {
    task,
    project: projects.find((project) => project.id === chosen) ?? null,
    includeDescription,
    comments,
    instructions,
  };
  const brief = buildClaudeBrief(input);

  const copy = async () => {
    try {
      await copyText(brief);
      toast.success("Скопировано для Claude");
    } catch (error) {
      toast.error(errorText(error, "Не удалось скопировать"));
    }
  };

  return (
    <section
      aria-labelledby="claude-brief"
      className="flex flex-col gap-3 rounded-lg border border-line bg-panel p-4"
    >
      <h2 id="claude-brief" className="flex items-center gap-2 text-sm font-medium">
        <ClipboardCopy className="size-4 text-accent" /> Передать в Claude
      </h2>
      {projects.length ? (
        <Field
          label="Репозиторий"
          hint={linked.length ? undefined : "Проект задачи не связан ни с одним репозиторием"}
        >
          {(control) => (
            <Select
              {...control}
              value={chosen}
              onChange={(event) => setProjectId(event.target.value)}
            >
              <option value={NO_PROJECT}>Не указывать</option>
              <ProjectGroup label="Связаны с проектом задачи" projects={linked} />
              <ProjectGroup
                label={linked.length ? "Другие репозитории" : "Репозитории"}
                projects={others}
              />
            </Select>
          )}
        </Field>
      ) : (
        <p className="text-sm text-muted">
          Чтобы указать папку с кодом, добавь репозиторий на вкладке{" "}
          <Link to="/development/repos" className="text-accent hover:underline">
            «Репозитории»
          </Link>
          .
        </p>
      )}
      <Field label="Указания для Claude" hint="Что учесть, чего не трогать, как проверить">
        {(control) => (
          <Textarea
            {...control}
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
          />
        )}
      </Field>
      <details className="group rounded-md border border-line bg-canvas/40">
        <summary className="cursor-pointer px-3 py-2 text-xs text-muted select-none hover:text-ink">
          Что будет скопировано
        </summary>
        <pre
          aria-label="Текст для Claude"
          className="max-h-80 overflow-auto border-t border-line p-3 font-mono text-xs break-words whitespace-pre-wrap"
        >
          {brief}
        </pre>
      </details>
      <div>
        <Button variant="primary" onClick={() => void copy()} disabled={!hasBriefContent(input)}>
          <ClipboardCopy className="size-4" /> Скопировать для Claude
        </Button>
      </div>
    </section>
  );
}

interface ProjectGroupProps {
  readonly label: string;
  readonly projects: ReadonlyArray<Project>;
}

function ProjectGroup({ label, projects }: ProjectGroupProps) {
  if (!projects.length) return null;
  return (
    <optgroup label={label}>
      {projects.map((project) => (
        <option key={project.id} value={project.id}>
          {project.name}
        </option>
      ))}
    </optgroup>
  );
}
