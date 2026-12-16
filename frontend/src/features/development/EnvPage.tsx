import { format } from "date-fns";
import { ru } from "date-fns/locale/ru";
import {
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  Pencil,
  Plus,
  ScanSearch,
  Trash2,
  Upload,
} from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router";

import { Button, IconButton } from "@/components/ui/Button";
import { Confirm, Dialog } from "@/components/ui/Dialog";
import { Field, Input, REQUIRED, Select, Textarea } from "@/components/ui/Field";

import { DevelopmentLayout } from "./DevelopmentLayout";
import type { EnvComparison, EnvSet } from "./envApi";
import {
  useApplyEnv,
  useCaptureEnv,
  useCompareEnv,
  useCopyEnvSet,
  useCreateEnvSet,
  useDeleteEnvSet,
  useEnvSets,
  useRevealEnvSet,
  useUpdateEnvSet,
} from "./envHooks";
import { useProjects } from "./hooks";
import { ProjectPicker } from "./ProjectPicker";

const DEFAULT_TARGET = ".env";
/** Сколько имён переменных показывать в карточке до «ещё N» */
const VISIBLE_KEYS = 12;
/** Путь внутри репозитория: без абсолютного начала и выхода наверх */
const RELATIVE_PATH = /^(?![\\/])(?![a-zA-Z]:)(?!.*(?:^|[\\/])\.\.(?:[\\/]|$)).+$/u;

/** Наборы переменных окружения проектов: хранение, подстановка, перенос */
export function EnvPage() {
  const { projectId } = useParams();
  return (
    <DevelopmentLayout>
      <ProjectPicker
        basePath="/development/env"
        projectId={projectId}
        emptyHint="Выбери репозиторий, чтобы увидеть его наборы env."
      >
        {(id) => <EnvPanel key={id} projectId={id} />}
      </ProjectPicker>
    </DevelopmentLayout>
  );
}

type EnvDialog =
  | { kind: "capture" }
  | { kind: "create" }
  | { kind: "edit"; set: EnvSet }
  | { kind: "copy"; set: EnvSet };

function EnvPanel({ projectId }: { readonly projectId: string }) {
  const project = useProjects().data?.find((item) => item.id === projectId);
  const sets = useEnvSets(projectId);
  const compare = useCompareEnv(projectId);
  const [dialog, setDialog] = useState<EnvDialog | null>(null);
  const close = () => setDialog(null);

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5 p-4 md:p-6">
      <header className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-semibold">{project?.name ?? "Репозиторий"}</h1>
          <p className="truncate font-mono text-xs text-muted">{project?.localPath}</p>
        </div>
        <Button onClick={() => compare.mutate()} disabled={compare.isPending}>
          <ScanSearch className="size-4" />
          {compare.isPending ? "Сверяю…" : "Сверить с шаблонами"}
        </Button>
        <Button onClick={() => setDialog({ kind: "capture" })}>
          <Download className="size-4" /> Запомнить текущий
        </Button>
        <Button variant="primary" onClick={() => setDialog({ kind: "create" })}>
          <Plus className="size-4" /> Новый набор
        </Button>
      </header>

      {compare.data ? <ComparisonCard comparison={compare.data} /> : null}

      <section aria-label="Наборы env" className="flex flex-col gap-3">
        {sets.isPending ? <p className="text-sm text-muted">Загрузка наборов…</p> : null}
        {sets.isError ? (
          <p role="alert" className="text-sm text-red-300">
            {sets.error.message}
          </p>
        ) : null}
        {sets.data && !sets.data.length ? (
          <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">
            Наборов пока нет. «Запомнить текущий» сохранит настроенный локально .env, «Новый набор»
            — вставленный текст. Значения хранятся зашифрованными в учётных данных.
          </p>
        ) : null}
        {sets.data?.map((set) => (
          <EnvSetCard
            key={set.id}
            set={set}
            projectId={projectId}
            onEdit={() => setDialog({ kind: "edit", set })}
            onCopy={() => setDialog({ kind: "copy", set })}
          />
        ))}
      </section>

      {dialog?.kind === "capture" ? <CaptureDialog projectId={projectId} onClose={close} /> : null}
      {dialog?.kind === "create" ? <CreateDialog projectId={projectId} onClose={close} /> : null}
      {dialog?.kind === "edit" ? <EditDialog set={dialog.set} onClose={close} /> : null}
      {dialog?.kind === "copy" ? <CopyDialog set={dialog.set} onClose={close} /> : null}
    </div>
  );
}

function ComparisonCard({ comparison }: { readonly comparison: EnvComparison }) {
  if (!comparison.files.length) {
    return (
      <p className="rounded-lg border border-line bg-panel p-3 text-sm text-muted">
        В репозитории нет шаблонов .env.example, .env.sample, .env.template или .env.dist.
      </p>
    );
  }
  return (
    <section aria-label="Сверка с шаблонами" className="flex flex-col gap-2">
      {comparison.files.map((file) => (
        <div key={file.template} className="rounded-lg border border-line bg-panel p-3 text-sm">
          <p className="flex items-center gap-2 font-mono text-xs">
            {file.ok ? <CheckCircle2 className="size-4 text-emerald-400" /> : null}
            {file.template} → {file.envFile}
          </p>
          {file.error ? <p className="mt-1 text-red-300">{file.error}</p> : null}
          {!file.envExists ? <p className="mt-1 text-amber-200">Файла {file.envFile} нет</p> : null}
          {file.ok ? <p className="mt-1 text-muted">Все переменные шаблона заданы</p> : null}
          <KeyLine label="Не хватает" keys={file.missing} tone="text-red-300" />
          <KeyLine label="Пустые" keys={file.empty} tone="text-amber-200" />
          <KeyLine label="Нет в шаблоне" keys={file.extra} tone="text-muted" />
        </div>
      ))}
    </section>
  );
}

function KeyLine({
  label,
  keys,
  tone,
}: {
  readonly label: string;
  readonly keys: ReadonlyArray<string>;
  readonly tone: string;
}) {
  if (!keys.length) return null;
  return (
    <p className={`mt-1 ${tone}`}>
      {label}: <span className="font-mono text-xs">{keys.join(", ")}</span>
    </p>
  );
}

interface EnvSetCardProps {
  readonly set: EnvSet;
  readonly projectId: string;
  readonly onEdit: () => void;
  readonly onCopy: () => void;
}

function EnvSetCard({ set, projectId, onEdit, onCopy }: EnvSetCardProps) {
  const apply = useApplyEnv(projectId);
  const remove = useDeleteEnvSet();
  const hidden = set.keys.length - VISIBLE_KEYS;

  return (
    <article
      aria-label={set.name}
      className="flex flex-col gap-2 rounded-lg border border-line bg-panel p-4"
    >
      <div className="flex flex-wrap items-start gap-2">
        <FileCode2 className="mt-0.5 size-4 shrink-0 text-emerald-300" />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-medium">{set.name}</h2>
          <p className="text-xs text-muted">
            <span className="font-mono">{set.target}</span> · переменных {set.keys.length} · изменён{" "}
            {format(set.updatedAt, "d MMM yyyy, HH:mm", { locale: ru })}
          </p>
        </div>
        <Confirm
          trigger={
            <Button variant="primary" disabled={apply.isPending}>
              <Upload className="size-4" />
              {apply.isPending ? "Подставляю…" : "Подставить"}
            </Button>
          }
          title={`Подставить «${set.name}»?`}
          description={`Файл ${set.target} в репозитории будет перезаписан этим набором. Если текущий файл нужен, сначала запомни его отдельным набором.`}
          confirmLabel="Перезаписать"
          onConfirm={() => apply.mutate({ id: set.id, target: set.target })}
        />
        <IconButton label={`Изменить ${set.name}`} onClick={onEdit}>
          <Pencil className="size-4" />
        </IconButton>
        <IconButton label={`Копировать ${set.name} в другой проект`} onClick={onCopy}>
          <Copy className="size-4" />
        </IconButton>
        <Confirm
          trigger={
            <IconButton label={`Удалить ${set.name}`}>
              <Trash2 className="size-4" />
            </IconButton>
          }
          title="Удалить набор?"
          description="Значения удалятся из хранилища. Файл в репозитории не меняется."
          confirmLabel="Удалить"
          onConfirm={() => remove.mutate(set.id)}
        />
      </div>
      <p className="flex flex-wrap gap-1">
        {set.keys.slice(0, VISIBLE_KEYS).map((key) => (
          <span key={key} className="rounded bg-raised px-1.5 py-0.5 font-mono text-xs text-muted">
            {key}
          </span>
        ))}
        {hidden > 0 ? <span className="text-xs text-faint">и ещё {hidden}</span> : null}
      </p>
    </article>
  );
}

function targetError(target: string): string | undefined {
  return RELATIVE_PATH.test(target.trim())
    ? undefined
    : "Путь внутри репозитория, например .env или backend/.env";
}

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

function useNameTarget(initialName = "", initialTarget = DEFAULT_TARGET) {
  const [name, setName] = useState(initialName);
  const [target, setTarget] = useState(initialTarget);
  const [showErrors, setShowErrors] = useState(false);
  const valid = Boolean(name.trim()) && !targetError(target);
  return { name, setName, target, setTarget, showErrors, setShowErrors, valid };
}

function CaptureDialog({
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

function CreateDialog({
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

function EditDialog({ set, onClose }: { readonly set: EnvSet; readonly onClose: () => void }) {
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

function CopyDialog({ set, onClose }: { readonly set: EnvSet; readonly onClose: () => void }) {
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
