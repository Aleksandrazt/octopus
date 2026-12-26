import { FileSearch, Upload } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import { Confirm, Dialog } from "@/components/ui/Dialog";
import { Field, Input } from "@/components/ui/Field";
import { InlineNotice } from "@/components/ui/Notice";

import {
  CONFLICT_POLICIES,
  type ConflictPolicy,
  isActive,
  type DataBlock,
  type JobRequest,
  type Manifest,
} from "./api";
import { useCreateJob, useJob } from "./hooks";
import { JobResult } from "./JobResult";
import { blockTitle, CONFLICT_POLICY_VIEWS } from "./labels";

interface ImportDialogProps {
  readonly archive: string | null;
  readonly blocks: ReadonlyArray<DataBlock>;
  readonly busy: boolean;
  readonly onClose: () => void;
}

/**
 * Импорт архива: сначала архив открывается паролем и показывает свои блоки, затем
 * можно посчитать, что добавится (отчёт остаётся в окне), и импортировать. Пароль
 * живёт только в окне
 */
export function ImportDialog({ archive, blocks, busy, onClose }: ImportDialogProps) {
  return (
    <Dialog
      open={archive !== null}
      onOpenChange={(open) => (open ? undefined : onClose())}
      title="Импорт архива"
      description={archive ?? undefined}
    >
      {archive ? (
        <ImportForm archive={archive} blocks={blocks} busy={busy} onDone={onClose} />
      ) : null}
    </Dialog>
  );
}

interface ImportFormProps {
  readonly archive: string;
  readonly blocks: ReadonlyArray<DataBlock>;
  readonly busy: boolean;
  readonly onDone: () => void;
}

function ImportForm({ archive, blocks, busy, onDone }: ImportFormProps) {
  const [passphrase, setPassphrase] = useState("");
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const create = useCreateJob();
  const inspect = useJob(inspectId);
  const preview = useJob(previewId);
  const counting = previewId !== null && (!preview.data || isActive(preview.data));
  const opening = create.isPending || (inspect.data ? isActive(inspect.data) : inspectId !== null);
  const manifest = inspect.data?.status === "succeeded" ? inspect.data.manifest : null;

  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate(
            { kind: "inspect", archive, passphrase },
            { onSuccess: (job) => setInspectId(job.id) },
          );
        }}
      >
        <Field label="Пароль архива" className="flex-1">
          {(control) => (
            <Input
              {...control}
              type="password"
              autoComplete="off"
              autoFocus
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
            />
          )}
        </Field>
        <Button type="submit" disabled={!passphrase || opening || busy}>
          <FileSearch className="size-4" />
          {opening ? "Открываю…" : "Открыть архив"}
        </Button>
      </form>
      {inspect.data?.status === "failed" ? (
        <InlineNotice>{inspect.data.error ?? "Архив не открылся"}</InlineNotice>
      ) : null}
      {manifest ? (
        <ImportChoice
          archive={archive}
          passphrase={passphrase}
          manifest={manifest}
          blocks={blocks}
          busy={busy || create.isPending}
          onChange={() => setPreviewId(null)}
          onSubmit={(request) =>
            create.mutate(
              request,
              request.dry_run
                ? { onSuccess: (job) => setPreviewId(job.id) }
                : { onSuccess: onDone },
            )
          }
        >
          {counting ? <p className="text-sm text-faint">Считаю, что добавится…</p> : null}
          {preview.data && !isActive(preview.data) ? <JobResult job={preview.data} /> : null}
        </ImportChoice>
      ) : null}
    </div>
  );
}

interface ImportChoiceProps {
  readonly archive: string;
  readonly passphrase: string;
  readonly manifest: Manifest;
  readonly blocks: ReadonlyArray<DataBlock>;
  readonly busy: boolean;
  /** Выбор поменялся: прежний подсчёт «Что добавится» больше не про него */
  readonly onChange: () => void;
  readonly onSubmit: (request: Extract<JobRequest, { kind: "import" }>) => void;
  /** Подсчёт «Что добавится» под выбором блоков */
  readonly children?: ReactNode;
}

function ImportChoice({
  archive,
  passphrase,
  manifest,
  blocks,
  busy,
  onChange,
  onSubmit,
  children,
}: ImportChoiceProps) {
  const installed = new Set(blocks.filter((block) => block.installed).map((block) => block.name));
  const available = manifest.blocks.filter((block) => installed.has(block.name));
  const [selected, setSelected] = useState(() => new Set(available.map((block) => block.name)));
  const [allowPartial, setAllowPartial] = useState(false);
  const [onConflict, setOnConflict] = useState<ConflictPolicy>("newer");
  const submit = (dryRun: boolean) =>
    onSubmit({
      kind: "import",
      archive,
      passphrase,
      blocks: [...selected],
      dry_run: dryRun,
      allow_partial: allowPartial,
      on_conflict: onConflict,
    });

  return (
    <div className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-xs font-medium text-muted">Блоки архива</legend>
        {manifest.blocks.map((block) => {
          const present = installed.has(block.name);
          return (
            <label key={block.name} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                disabled={!present}
                checked={selected.has(block.name)}
                onChange={() => {
                  onChange();
                  setSelected((current) => {
                    const next = new Set(current);
                    if (!next.delete(block.name)) {
                      next.add(block.name);
                    }
                    return next;
                  });
                }}
              />
              <span className="flex-1">{blockTitle(block.name)}</span>
              <span className="text-xs text-faint">
                {present
                  ? `строк ${block.rows}${block.files !== null ? `, файлов ${block.files}` : ""}`
                  : "не установлен на стенде"}
              </span>
            </label>
          );
        })}
      </fieldset>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-xs font-medium text-muted">
          Если запись есть и здесь, и в архиве, но отличается
        </legend>
        {CONFLICT_POLICIES.map((policy) => (
          <label key={policy} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="on-conflict"
              checked={onConflict === policy}
              onChange={() => {
                onChange();
                setOnConflict(policy);
              }}
            />
            {CONFLICT_POLICY_VIEWS[policy].label}
          </label>
        ))}
        <p className="text-xs text-faint">{CONFLICT_POLICY_VIEWS[onConflict].hint}</p>
      </fieldset>
      <label className="flex items-center gap-2 text-sm text-muted">
        <input
          type="checkbox"
          checked={allowPartial}
          onChange={(event) => {
            onChange();
            setAllowPartial(event.target.checked);
          }}
        />
        Разрешить импорт в более старую сборку: недостающие на стенде колонки потеряются
      </label>
      <p className="text-xs text-faint">
        Импорт ничего не удаляет, а повторный импорт ничего не задвоит. Отличия, которые не
        перенеслись, покажет отчёт.
      </p>
      {children}
      <div className="flex justify-end gap-2">
        <Button disabled={busy || selected.size === 0} onClick={() => submit(true)}>
          Что добавится
        </Button>
        <Confirm
          trigger={
            <Button variant="primary" disabled={busy || selected.size === 0}>
              <Upload className="size-4" />
              Импортировать
            </Button>
          }
          title="Импортировать архив?"
          description={`Данные блоков (${[...selected].map(blockTitle).join(", ")}) перенесутся на стенд. ${CONFLICT_POLICY_VIEWS[onConflict].hint} Отменить импорт одной кнопкой не получится.`}
          confirmLabel="Импортировать"
          onConfirm={() => submit(false)}
        />
      </div>
    </div>
  );
}
