import { ArrowRight, Rocket } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import { Button } from "@/components/ui/Button";
import { Field, Select, Textarea } from "@/components/ui/Field";

import type { BitrixTask, Project } from "./api";
import { useStartRun } from "./hooks";
import { linkedProjects } from "./tasks";

/** Ограничение совпадает с StartDevelopmentRun.instructions в services/development */
const INSTRUCTIONS_MAX = 8000;

interface StartRunFormProps {
  readonly task: BitrixTask;
  readonly projects: ReadonlyArray<Project>;
  readonly includeDescription: boolean;
  readonly commentIds: ReadonlyArray<number>;
}

/** Передача задачи в разработку: репозиторий, свои указания и выбранный контекст */
export function StartRunForm({
  task,
  projects,
  includeDescription,
  commentIds,
}: StartRunFormProps) {
  const linked = linkedProjects(projects, task.groupId);
  const others = projects.filter((project) => !linked.includes(project));
  const [projectId, setProjectId] = useState("");
  const [instructions, setInstructions] = useState("");
  // UUID живёт до успешного запуска: повторное нажатие после сбоя не создаст второй запуск
  const [runId, setRunId] = useState(() => crypto.randomUUID());
  const [startedId, setStartedId] = useState<string | null>(null);
  const start = useStartRun();
  const chosen = projectId || linked[0]?.id || others[0]?.id || "";

  if (!projects.length) {
    return (
      <section className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">
        Чтобы передать задачу в разработку, добавь репозиторий на вкладке{" "}
        <Link to="/development/repos" className="text-accent hover:underline">
          «Репозитории»
        </Link>
        .
      </section>
    );
  }

  const submit = () =>
    start.mutate(
      {
        runId,
        request: {
          projectId: chosen,
          taskId: task.id,
          instructions: instructions.trim(),
          includeDescription,
          commentIds,
        },
      },
      {
        onSuccess: (id) => {
          setStartedId(id);
          setRunId(crypto.randomUUID());
        },
      },
    );

  return (
    <section
      aria-labelledby="start-run"
      className="flex flex-col gap-3 rounded-lg border border-line bg-panel p-4"
    >
      <h2 id="start-run" className="flex items-center gap-2 text-sm font-medium">
        <Rocket className="size-4 text-accent" /> Передать в разработку
      </h2>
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
            {linked.length ? (
              <optgroup label="Связаны с проектом задачи">
                {linked.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {others.length ? (
              <optgroup label={linked.length ? "Другие репозитории" : "Репозитории"}>
                {others.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </Select>
        )}
      </Field>
      <Field label="Указания исполнителю" hint="Что учесть, чего не трогать, как проверить">
        {(control) => (
          <Textarea
            {...control}
            value={instructions}
            maxLength={INSTRUCTIONS_MAX}
            onChange={(event) => setInstructions(event.target.value)}
          />
        )}
      </Field>
      <p className="text-xs text-muted">
        Передаётся: название
        {includeDescription ? ", описание" : ""}
        {commentIds.length ? `, комментарии: ${commentIds.length}` : ""}
        {instructions.trim() ? ", твои указания" : ""}.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={submit} disabled={start.isPending || !chosen}>
          {start.isPending ? "Запускаю…" : "Запустить разработку"}
        </Button>
        {startedId ? (
          <Link
            to={`/development/runs/${startedId}`}
            className="inline-flex items-center gap-1 text-sm text-accent hover:underline"
          >
            Запуск принят — открыть ход работы <ArrowRight className="size-3.5" />
          </Link>
        ) : null}
      </div>
    </section>
  );
}
