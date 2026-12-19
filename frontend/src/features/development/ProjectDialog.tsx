import { zodResolver } from "@hookform/resolvers/zod";
import { FolderSearch } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Button, Dialog, Field, Input, REQUIRED, Textarea } from "@/components/ui";

import type { BitrixRef, Project, ProjectDraft } from "./api";
import { GroupPicker } from "./BitrixGroupPicker";
import { FolderBrowser } from "./FolderBrowser";
import { folderProblem, useRepositoryInfo } from "./folderHooks";
import { type ProjectSave, useCreateProject, useUpdateProject } from "./hooks";

/** Ограничения совпадают с CreateProject в services/development/schema/project.py */
const NAME_MAX = 200;
/** Абсолютный путь Windows (C:\…, C:/…) или POSIX (/…) */
const ABSOLUTE_PATH = /^(?:[a-zA-Z]:[\\/]|\\\\|\/)/u;

const formSchema = z.object({
  name: z.string().trim().min(1, REQUIRED).max(NAME_MAX, "Слишком длинное название"),
  localPath: z
    .string()
    .trim()
    .min(1, REQUIRED)
    .regex(ABSOLUTE_PATH, "Нужен абсолютный путь, например F:\\Code\\site"),
  repository: z.string().trim(),
  defaultBranch: z.string().trim().min(1, REQUIRED),
  description: z.string(),
});

type FormValues = z.infer<typeof formSchema>;

function toFormValues(project: Project | null): FormValues {
  return {
    name: project?.name ?? "",
    localPath: project?.localPath ?? "",
    repository: project?.repository ?? "",
    defaultBranch: project?.defaultBranch ?? "main",
    description: project?.description ?? "",
  };
}

function toDraft(values: FormValues): ProjectDraft {
  return {
    name: values.name,
    localPath: values.localPath,
    repository: values.repository || null,
    defaultBranch: values.defaultBranch,
    description: values.description.trim() || null,
  };
}

interface ProjectDialogProps {
  /** null — новый репозиторий */
  readonly project: Project | null;
  readonly onClose: () => void;
}

/** Окно добавления и правки репозитория вместе со связями с проектами Битрикс24 */
export function ProjectDialog({ project, onClose }: ProjectDialogProps) {
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={project ? "Репозиторий" : "Новый репозиторий"}
      description={project?.name}
    >
      {project ? (
        <EditForm project={project} onClose={onClose} />
      ) : (
        <CreateForm onClose={onClose} />
      )}
    </Dialog>
  );
}

function CreateForm({ onClose }: { readonly onClose: () => void }) {
  const create = useCreateProject();
  return (
    <ProjectForm
      project={null}
      submitLabel="Добавить"
      onCancel={onClose}
      onSubmit={async (save) => {
        await create.mutateAsync(save);
        onClose();
      }}
    />
  );
}

function EditForm({
  project,
  onClose,
}: {
  readonly project: Project;
  readonly onClose: () => void;
}) {
  const update = useUpdateProject(project.id);
  return (
    <ProjectForm
      project={project}
      submitLabel="Сохранить"
      onCancel={onClose}
      onSubmit={async (save) => {
        await update.mutateAsync(save);
        onClose();
      }}
    />
  );
}

interface ProjectFormProps {
  readonly project: Project | null;
  readonly submitLabel: string;
  readonly onCancel: () => void;
  readonly onSubmit: (save: ProjectSave) => Promise<void>;
}

function ProjectForm({ project, submitLabel, onCancel, onSubmit }: ProjectFormProps) {
  const [groups, setGroups] = useState<ReadonlyArray<BitrixRef>>(project?.bitrixGroups ?? []);
  const [browsing, setBrowsing] = useState(false);
  const info = useRepositoryInfo();
  const {
    register,
    handleSubmit,
    getValues,
    setValue,
    setError,
    formState: { errors, isSubmitting, dirtyFields },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: toFormValues(project),
  });

  /** Подставляет remote и основную ветку из Git, не трогая то, что пользователь уже ввёл */
  const fillFromRepository = async (path: string) => {
    const found = await info.mutateAsync(path).catch(() => null);
    if (!found?.repository) return;
    if (found.remote && !getValues("repository").trim()) {
      setValue("repository", found.remote, { shouldDirty: true });
    }
    if (found.defaultBranch && !dirtyFields.defaultBranch) {
      setValue("defaultBranch", found.defaultBranch, { shouldValidate: true });
    }
  };

  const pick = (path: string, name: string) => {
    setBrowsing(false);
    setValue("localPath", path, { shouldDirty: true, shouldValidate: true });
    if (!getValues("name").trim()) setValue("name", name, { shouldValidate: true });
    void fillFromRepository(path);
  };

  const localPathHint = pathHint(info.isPending, info.data?.repository);

  const submit = handleSubmit(async (values) => {
    // Папку проверяем при создании и при смене пути: Development не видит диск компьютера
    const problem =
      project?.localPath === values.localPath ? null : await folderProblem(values.localPath);
    if (problem) {
      setError("localPath", { message: problem }, { shouldFocus: true });
      return;
    }
    try {
      await onSubmit({ draft: toDraft(values), groups });
    } catch {
      // Причину уже показало уведомление мутации, окно остаётся открытым
    }
  });

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)} noValidate>
      <Field label="Название" required error={errors.name?.message}>
        {(control) => <Input {...control} {...register("name")} placeholder="Сайт" autoFocus />}
      </Field>
      <Field label="Папка с кодом" required error={errors.localPath?.message} hint={localPathHint}>
        {(control) => (
          <div className="flex gap-2">
            <Input
              {...control}
              {...register("localPath", {
                onBlur: (event: { target: { value: string } }) => {
                  const path = event.target.value.trim();
                  if (ABSOLUTE_PATH.test(path) && !getValues("repository").trim()) {
                    void fillFromRepository(path);
                  }
                },
              })}
              placeholder="F:\Code\site"
              className="min-w-0 flex-1 font-mono"
            />
            <Button onClick={() => setBrowsing((open) => !open)} aria-expanded={browsing}>
              <FolderSearch className="size-4" /> Обзор…
            </Button>
          </div>
        )}
      </Field>
      {browsing ? (
        <FolderBrowser
          start={getValues("localPath").trim() || null}
          onPick={pick}
          onClose={() => setBrowsing(false)}
        />
      ) : null}
      <div className="grid grid-cols-[1fr_9rem] gap-3">
        <Field label="Удалённый репозиторий">
          {(control) => (
            <Input {...control} {...register("repository")} placeholder="git@github.com:…" />
          )}
        </Field>
        <Field label="Основная ветка" required error={errors.defaultBranch?.message}>
          {(control) => <Input {...control} {...register("defaultBranch")} />}
        </Field>
      </div>
      <Field label="Заметки">
        {(control) => <Textarea {...control} {...register("description")} className="min-h-14" />}
      </Field>
      <GroupPicker value={groups} onChange={setGroups} />
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>Отмена</Button>
        <Button type="submit" variant="primary" disabled={isSubmitting}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/** Подсказка под путём: читаем репозиторий, в папке нет Git или что вводить */
function pathHint(reading: boolean, repository: boolean | undefined): string {
  if (reading) {
    return "Читаю репозиторий…";
  }
  return repository === false
    ? "В этой папке нет Git-репозитория"
    : "Путь на компьютере, где лежит клон репозитория";
}
