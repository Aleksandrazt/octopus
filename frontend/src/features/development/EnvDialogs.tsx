import { useState } from "react";

import { Button, Dialog, Field, Input, REQUIRED, Select, Textarea } from "@/components/ui";

import type { EnvSet } from "./envApi";
import {
  useCaptureEnv,
  useCopyEnvSet,
  useCreateEnvSet,
  useRevealEnvSet,
  useUpdateEnvSet,
} from "./envHooks";
import { useProjects } from "./hooks";
import { targetError, useNameTarget } from "./useNameTarget";

interface NameTargetProps {
  readonly name: string;
  readonly target: string;
  readonly onName: (value: string) => void;
  readonly onTarget: (value: string) => void;
  readonly showErrors: boolean;
}

function NameTargetFields({ name, target, onName, onTarget, showErrors }: NameTargetProps) {
  return (
    <div className="grid grid-cols-[1fr_10rem] gap-3">
      <Field label="Название" required error={showErrors && !name.trim() ? REQUIRED : undefined}>
        {(control) => (
          <Input
            {...control}
            value={name}
            placeholder="Локальный стенд"
            onChange={(e) => onName(e.target.value)}
          />
        )}
      </Field>
      <Field label="Файл" required error={showErrors ? targetError(target) : undefined}>
        {(control) => (
          <Input
            {...control}
            value={target}
            className="font-mono"
            onChange={(e) => onTarget(e.target.value)}
          />
        )}
      </Field>
    </div>
  );
}

function DialogActions({
  onCancel,
  label,
  pending,
}: {
  readonly onCancel: () => void;
  readonly label: string;
  readonly pending: boolean;
}) {
  return (
    <div className="flex justify-end gap-2">
      <Button onClick={onCancel}>Отмена</Button>
      <Button type="submit" variant="primary" disabled={pending}>
        {label}
      </Button>
    </div>
  );
}

export function CaptureDialog({
  projectId,
  onClose,
}: {
  readonly projectId: string;
  readonly onClose: () => void;
}) {
  const form = useNameTarget();
  const capture = useCaptureEnv(projectId);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Запомнить текущий .env"
      description="Файл прочитает Worker и сохранит прямо в зашифрованное хранилище"
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          form.setShowErrors(true);
          if (!form.valid) return;
          capture.mutate(
            { name: form.name.trim(), target: form.target.trim() },
            { onSuccess: onClose },
          );
        }}
      >
        <NameTargetFields
          name={form.name}
          target={form.target}
          onName={form.setName}
          onTarget={form.setTarget}
          showErrors={form.showErrors}
        />
        <DialogActions
          onCancel={onClose}
          label={capture.isPending ? "Сохраняю…" : "Запомнить"}
          pending={capture.isPending}
        />
      </form>
    </Dialog>
  );
}

export function CreateDialog({
  projectId,
  onClose,
}: {
  readonly projectId: string;
  readonly onClose: () => void;
}) {
  const form = useNameTarget();
  const [content, setContent] = useState("");
  const create = useCreateEnvSet(projectId);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title="Новый набор env">
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          form.setShowErrors(true);
          if (!form.valid) return;
          create.mutate(
            { name: form.name.trim(), target: form.target.trim(), content },
            { onSuccess: onClose },
          );
        }}
      >
        <NameTargetFields
          name={form.name}
          target={form.target}
          onName={form.setName}
          onTarget={form.setTarget}
          showErrors={form.showErrors}
        />
        <Field label="Содержимое" hint="Строки KEY=value, как в файле .env">
          {(control) => (
            <Textarea
              {...control}
              value={content}
              onChange={(event) => setContent(event.target.value)}
              className="min-h-48 font-mono text-xs"
              spellCheck={false}
            />
          )}
        </Field>
        <DialogActions onCancel={onClose} label="Сохранить" pending={create.isPending} />
      </form>
    </Dialog>
  );
}

export function EditDialog({
  set,
  onClose,
}: {
  readonly set: EnvSet;
  readonly onClose: () => void;
}) {
  const form = useNameTarget(set.name, set.target);
  const reveal = useRevealEnvSet();
  const update = useUpdateEnvSet();
  const [content, setContent] = useState<string | null>(null);

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Набор env"
      description={set.name}
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          form.setShowErrors(true);
          if (!form.valid) return;
          const changes = {
            name: form.name.trim(),
            target: form.target.trim(),
            ...(content === null ? {} : { content }),
          };
          update.mutate({ id: set.id, changes }, { onSuccess: onClose });
        }}
      >
        <NameTargetFields
          name={form.name}
          target={form.target}
          onName={form.setName}
          onTarget={form.setTarget}
          showErrors={form.showErrors}
        />
        {content === null ? (
          <Button
            onClick={() => reveal.mutate(set.id, { onSuccess: setContent })}
            disabled={reveal.isPending}
            className="self-start"
          >
            {reveal.isPending ? "Открываю…" : "Показать и изменить значения"}
          </Button>
        ) : (
          <Field label="Содержимое">
            {(control) => (
              <Textarea
                {...control}
                value={content}
                onChange={(event) => setContent(event.target.value)}
                className="min-h-48 font-mono text-xs"
                spellCheck={false}
              />
            )}
          </Field>
        )}
        <DialogActions onCancel={onClose} label="Сохранить" pending={update.isPending} />
      </form>
    </Dialog>
  );
}

export function CopyDialog({
  set,
  onClose,
}: {
  readonly set: EnvSet;
  readonly onClose: () => void;
}) {
  const projects = (useProjects().data ?? []).filter((project) => project.id !== set.projectId);
  const [projectId, setProjectId] = useState("");
  const form = useNameTarget(set.name, set.target);
  const copy = useCopyEnvSet();
  const chosen = projectId || projects[0]?.id || "";

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Копировать набор"
      description={set.name}
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          form.setShowErrors(true);
          if (!form.valid || !chosen) return;
          copy.mutate(
            { id: set.id, projectId: chosen, name: form.name.trim(), target: form.target.trim() },
            { onSuccess: onClose },
          );
        }}
      >
        {projects.length ? (
          <Field label="В репозиторий">
            {(control) => (
              <Select
                {...control}
                value={chosen}
                onChange={(event) => setProjectId(event.target.value)}
              >
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : (
          <p className="text-sm text-muted">Других репозиториев нет.</p>
        )}
        <NameTargetFields
          name={form.name}
          target={form.target}
          onName={form.setName}
          onTarget={form.setTarget}
          showErrors={form.showErrors}
        />
        <DialogActions onCancel={onClose} label="Копировать" pending={copy.isPending || !chosen} />
      </form>
    </Dialog>
  );
}
