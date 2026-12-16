import { format } from "date-fns";
import { ru } from "date-fns/locale/ru";
import {
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Copy,
  Download,
  FileCode2,
  FileQuestion,
  Pencil,
  Plus,
  ScanSearch,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useParams } from "react-router";

import { Button, IconButton } from "@/components/ui/Button";
import { Confirm, Dialog } from "@/components/ui/Dialog";
import { Field, Input, REQUIRED, Select, Textarea } from "@/components/ui/Field";
import { InlineNotice } from "@/components/ui/Notice";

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

      {compare.data ? (
        <ComparisonCard comparison={compare.data} onClose={() => compare.reset()} />
      ) : null}

      <section aria-label="Наборы env" className="flex flex-col gap-3">
        {sets.isPending ? <p className="text-sm text-muted">Загрузка наборов…</p> : null}
        {sets.isError ? <InlineNotice>{sets.error.message}</InlineNotice> : null}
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

type ComparedFile = EnvComparison["files"][number];

/** Строгость состояния файла: сначала то, что требует внимания */
function fileRank(file: ComparedFile): number {
  if (file.error) return 0;
  if (!file.envExists) return 1;
  if (file.missing.length) return 2;
  if (file.empty.length) return 3;
  return 4;
}

/** Папка шаблона внутри репозитория или «корень» для файлов верхнего уровня */
function folderOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "корень" : path.slice(0, slash);
}

function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function ComparisonCard({
  comparison,
  onClose,
}: {
  readonly comparison: EnvComparison;
  readonly onClose: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const files = [...comparison.files].sort(
    (left, right) =>
      fileRank(left) - fileRank(right) || left.template.localeCompare(right.template),
  );
  const ready = files.filter((file) => file.ok).length;
  const absent = files.filter((file) => !file.error && !file.envExists).length;
  const lacking = files.length - ready - absent;
  const visible = showAll ? files : files.filter((file) => !file.ok);

  return (
    <section
      aria-label="Сверка с шаблонами"
      className="overflow-hidden rounded-lg border border-line bg-panel text-sm"
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-2">
        <h2 className="font-medium">Сверка с шаблонами</h2>
        {files.length ? (
          <p className="flex flex-wrap gap-x-3 text-xs text-muted">
            <span>Файлов: {files.length}</span>
            <span className="text-emerald-300">готово {ready}</span>
            {lacking ? <span className="text-red-300">с пропусками {lacking}</span> : null}
            {absent ? <span className="text-amber-200">без .env {absent}</span> : null}
          </p>
        ) : null}
        <span className="flex-1" />
        {ready && ready < files.length ? (
          <Button
            variant="ghost"
            className="h-7 px-2 text-xs"
            onClick={() => setShowAll((value) => !value)}
          >
            {showAll ? "Только с проблемами" : `Показать все (${files.length})`}
          </Button>
        ) : null}
        <IconButton label="Скрыть сверку" className="size-7" onClick={onClose}>
          <X className="size-4" />
        </IconButton>
      </header>
      {!files.length ? (
        <p className="p-3 text-muted">
          В репозитории нет шаблонов .env.example, .env.sample, .env.template или .env.dist.
        </p>
      ) : null}
      {files.length && !visible.length ? (
        <p className="flex items-center gap-2 p-3 text-muted">
          <CheckCircle2 className="size-4 text-emerald-400" /> Все переменные шаблонов заданы
        </p>
      ) : null}
      <ul className="divide-y divide-line">
        {visible.map((file) => (
          <ComparedFileRow key={file.template} file={file} />
        ))}
      </ul>
    </section>
  );
}

/** Файл одной строкой со счётчиками; имена переменных раскрываются по нажатию */
function ComparedFileRow({ file }: { readonly file: ComparedFile }) {
  const status = file.error
    ? { icon: CircleAlert, tone: "text-red-300" }
    : !file.envExists
      ? { icon: FileQuestion, tone: "text-amber-200" }
      : file.ok
        ? { icon: CheckCircle2, tone: "text-emerald-400" }
        : { icon: CircleAlert, tone: file.missing.length ? "text-red-300" : "text-amber-200" };
  const Icon = status.icon;
  const expandable = file.envExists && !file.error && !file.ok;
  const summary = (
    <>
      <Icon className={`size-4 shrink-0 ${status.tone}`} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-mono text-xs text-ink">{folderOf(file.template)}</span>
        <span className="block truncate font-mono text-[11px] text-muted">
          {fileName(file.template)} → {fileName(file.envFile)}
        </span>
      </span>
      <span className="flex shrink-0 flex-wrap justify-end gap-1 text-[11px]">
        {file.error ? <Badge tone="bg-red-500/15 text-red-300">{file.error}</Badge> : null}
        {!file.error && !file.envExists ? (
          <Badge tone="bg-amber-500/15 text-amber-200">нет файла {fileName(file.envFile)}</Badge>
        ) : null}
        {file.envExists && file.missing.length ? (
          <Badge tone="bg-red-500/15 text-red-300">не хватает {file.missing.length}</Badge>
        ) : null}
        {file.envExists && file.empty.length ? (
          <Badge tone="bg-amber-500/15 text-amber-200">пустых {file.empty.length}</Badge>
        ) : null}
        {file.envExists && file.extra.length ? (
          <Badge tone="bg-raised text-muted">лишних {file.extra.length}</Badge>
        ) : null}
        {file.ok ? <span className="text-muted">Все переменные шаблона заданы</span> : null}
      </span>
    </>
  );
  if (!expandable) {
    return <li className="flex items-center gap-3 px-3 py-2">{summary}</li>;
  }
  return (
    <li>
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-3 px-3 py-2 hover:bg-raised/40">
          {summary}
          <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" />
        </summary>
        <div className="flex flex-col gap-2 px-3 pb-3 pl-10">
          <KeyChips label="Не хватает" keys={file.missing} tone="border-red-500/30 text-red-200" />
          <KeyChips label="Пустые" keys={file.empty} tone="border-amber-500/30 text-amber-100" />
          <KeyChips label="Нет в шаблоне" keys={file.extra} tone="border-line text-muted" />
        </div>
      </details>
    </li>
  );
}

function Badge({ tone, children }: { readonly tone: string; readonly children: ReactNode }) {
  return <span className={`rounded-full px-2 py-0.5 ${tone}`}>{children}</span>;
}

function KeyChips({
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
    <div>
      <p className="mb-1 text-xs text-muted">{label}</p>
      <ul aria-label={label} className="flex flex-wrap gap-1">
        {keys.map((key) => (
          <li key={key} className={`rounded border px-1.5 py-0.5 font-mono text-[11px] ${tone}`}>
            {key}
          </li>
        ))}
      </ul>
    </div>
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
