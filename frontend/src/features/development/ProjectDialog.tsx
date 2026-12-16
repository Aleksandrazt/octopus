import { zodResolver } from "@hookform/resolvers/zod";
import { Search } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Input, REQUIRED, Textarea } from "@/components/ui/Field";

import type { BitrixRef, Project, ProjectDraft } from "./api";
import { type ProjectSave, useBitrixGroups, useCreateProject, useUpdateProject } from "./hooks";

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
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: toFormValues(project),
  });

  const submit = handleSubmit(async (values) => {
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
      <Field
        label="Папка с кодом"
        required
        error={errors.localPath?.message}
        hint="Путь на компьютере, где лежит клон репозитория"
      >
        {(control) => (
          <Input
            {...control}
            {...register("localPath")}
            placeholder="F:\Code\site"
            className="font-mono"
          />
        )}
      </Field>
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

interface GroupPickerProps {
  readonly value: ReadonlyArray<BitrixRef>;
  readonly onChange: (groups: ReadonlyArray<BitrixRef>) => void;
}

/** Выбор проектов Битрикс24; уже связанные остаются, даже если их нет в списке портала */
function GroupPicker({ value, onChange }: GroupPickerProps) {
  const groups = useBitrixGroups();
  const [search, setSearch] = useState("");
  const selected = new Set(value.map((group) => group.id));
  const known = new Map((groups.data ?? []).map((group) => [group.id, group]));
  for (const group of value) if (!known.has(group.id)) known.set(group.id, group);
  const needle = search.trim().toLocaleLowerCase("ru");
  const options = [...known.values()].filter(
    (group) => !needle || group.name.toLocaleLowerCase("ru").includes(needle),
  );

  const toggle = (group: BitrixRef) =>
    onChange(
      selected.has(group.id) ? value.filter((item) => item.id !== group.id) : [...value, group],
    );

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-xs font-medium text-muted">
        Проекты Битрикс24 {value.length ? `· выбрано ${value.length}` : ""}
      </legend>
      <label className="flex h-8 items-center gap-2 rounded-md border border-line bg-canvas px-2.5 focus-within:border-accent">
        <Search className="size-4 text-faint" />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Найти проект"
          aria-label="Найти проект Битрикс24"
          className="w-full bg-transparent text-sm outline-none placeholder:text-faint"
        />
      </label>
      {groups.isError ? (
        <p role="alert" className="text-xs text-red-300">
          {groups.error.message}
        </p>
      ) : null}
      {groups.isPending ? <p className="text-xs text-muted">Загрузка проектов…</p> : null}
      <ul className="flex max-h-48 flex-col gap-0.5 overflow-y-auto rounded-md border border-line p-1">
        {options.map((group) => (
          <li key={group.id}>
            <label className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-raised">
              <input
                type="checkbox"
                checked={selected.has(group.id)}
                onChange={() => toggle(group)}
                className="accent-accent"
              />
              {group.name || `Проект ${group.id}`}
            </label>
          </li>
        ))}
        {groups.data && !options.length ? (
          <li className="px-2 py-1 text-xs text-faint">Ничего не найдено</li>
        ) : null}
      </ul>
    </fieldset>
  );
}
