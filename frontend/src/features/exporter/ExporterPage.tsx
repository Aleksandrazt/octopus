import { Archive, Download, FileArchive, Package, PackagePlus, Trash2, Upload } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { SECTIONS } from "@/app/sections";
import { Button, IconButton } from "@/components/ui/Button";
import { Confirm } from "@/components/ui/Dialog";
import { Field, Input, Select } from "@/components/ui/Field";
import { InlineNotice } from "@/components/ui/Notice";
import { SectionIcon } from "@/components/ui/SectionIcon";
import { cn } from "@/lib/cn";
import { formatSize } from "@/lib/size";

import { fileUrl, isActive, type DataBlock, type Job, type StoredFile } from "./api";
import {
  useBlocks,
  useCreateJob,
  useDeleteFile,
  useFiles,
  useInstallerSource,
  useJobs,
  useRefreshAfterJobs,
  useUploadArchive,
} from "./hooks";
import { ImportDialog } from "./ImportDialog";
import { ChangesNotice, JobResult } from "./JobResult";
import { blockTitle, JOB_STATUS_VIEWS, MIN_PASSPHRASE_LENGTH } from "./labels";

const dateTimeFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
});

/**
 * Раздел «Перенос данных»: архивы данных блоков, импорт без дублей и установщик
 * для переноса «Осьминога» на другой компьютер
 */
export function ExporterPage() {
  const jobs = useJobs();
  const blocks = useBlocks();
  useRefreshAfterJobs(jobs.data);
  const busy = jobs.data?.some(isActive) ?? false;
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <SectionIcon section={SECTIONS.exporter} />
        <span className="text-sm font-medium">{SECTIONS.exporter.title}</span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-6 md:px-8">
          {blocks.isError ? (
            <InlineNotice title="Экспортер не отвечает">{blocks.error.message}</InlineNotice>
          ) : null}
          <Jobs jobs={jobs.data ?? []} />
          <ExportCard blocks={blocks.data ?? []} busy={busy} />
          <FilesCard blocks={blocks.data ?? []} busy={busy} />
          <InstallerCard busy={busy} />
        </div>
      </div>
    </div>
  );
}

interface CardProps {
  readonly title: string;
  readonly description?: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}

function Card({ title, description, action, children }: CardProps) {
  return (
    <section
      aria-label={title}
      className="flex flex-col gap-3 rounded-lg border border-line bg-panel p-4"
    >
      <div className="flex items-start gap-3">
        <div className="flex flex-1 flex-col gap-1">
          <h2 className="text-base font-semibold">{title}</h2>
          {description ? <p className="text-sm text-muted">{description}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Последнее задание с итогом и короткая история предыдущих */
function Jobs({ jobs }: { readonly jobs: ReadonlyArray<Job> }) {
  const [latest, ...earlier] = jobs;
  if (!latest) {
    return null;
  }
  return (
    <Card title="Задания">
      <JobItem job={latest} open />
      {earlier.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">
            Предыдущие задания: {earlier.length}
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {earlier.map((job) => (
              <li key={job.id}>
                <JobItem job={job} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </Card>
  );
}

function JobItem({ job, open = false }: { readonly job: Job; readonly open?: boolean }) {
  const status = JOB_STATUS_VIEWS[job.status];
  const header = (
    <span className="flex flex-wrap items-baseline gap-2">
      <span className="font-medium">{job.title}</span>
      <span className={cn("text-xs", status.tone)}>{status.label}</span>
      <span className="ml-auto text-xs text-faint">{dateTimeFormat.format(job.createdAt)}</span>
    </span>
  );
  if (isActive(job)) {
    return (
      <div role="status" className="flex flex-col gap-1 text-sm">
        {header}
        <p className="text-muted">
          Можно уйти со страницы: задание продолжится, итог появится здесь.
        </p>
      </div>
    );
  }
  return open ? (
    <div className="flex flex-col gap-3 text-sm">
      {header}
      <JobResult job={job} details="collapsed" />
    </div>
  ) : (
    <details className="rounded-md border border-line px-3 py-2">
      <summary className="cursor-pointer">{header}</summary>
      <div className="mt-2">
        <JobResult job={job} details="collapsed" />
      </div>
    </details>
  );
}

interface BlocksProps {
  readonly blocks: ReadonlyArray<DataBlock>;
  readonly busy: boolean;
}

/** Выгрузка выбранных блоков в новый зашифрованный архив */
function ExportCard({ blocks, busy }: BlocksProps) {
  const installed = blocks.filter((block) => block.installed);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [passphrase, setPassphrase] = useState("");
  const [repeat, setRepeat] = useState("");
  const create = useCreateJob();
  const chosen = installed.filter((block) => !excluded.has(block.name)).map((block) => block.name);
  const short = passphrase.length > 0 && passphrase.length < MIN_PASSPHRASE_LENGTH;
  const mismatch = repeat.length > 0 && repeat !== passphrase;
  const ready =
    chosen.length > 0 && passphrase.length >= MIN_PASSPHRASE_LENGTH && repeat === passphrase;

  return (
    <Card
      title="Новый архив"
      description="Данные выбранных блоков с файлами и ключами шифрования в одном файле, зашифрованном паролем. Из него данные восстанавливаются здесь или на другом компьютере."
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          const all = chosen.length === installed.length;
          create.mutate(
            { kind: "export", passphrase, blocks: all ? [] : chosen },
            {
              onSuccess: () => {
                setPassphrase("");
                setRepeat("");
              },
            },
          );
        }}
      >
        <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
          <legend className="mb-1 text-xs font-medium text-muted">Блоки</legend>
          {installed.map((block) => (
            <label key={block.name} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={!excluded.has(block.name)}
                onChange={() =>
                  setExcluded((current) => {
                    const next = new Set(current);
                    if (!next.delete(block.name)) {
                      next.add(block.name);
                    }
                    return next;
                  })
                }
              />
              {blockTitle(block.name)}
            </label>
          ))}
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Пароль архива"
            hint={`Не короче ${MIN_PASSPHRASE_LENGTH} символов. Без пароля архив не открыть`}
            error={short ? `Пароль короче ${MIN_PASSPHRASE_LENGTH} символов` : undefined}
          >
            {(control) => (
              <Input
                {...control}
                type="password"
                autoComplete="new-password"
                value={passphrase}
                onChange={(event) => setPassphrase(event.target.value)}
              />
            )}
          </Field>
          <Field label="Пароль ещё раз" error={mismatch ? "Пароли не совпадают" : undefined}>
            {(control) => (
              <Input
                {...control}
                type="password"
                autoComplete="new-password"
                value={repeat}
                onChange={(event) => setRepeat(event.target.value)}
              />
            )}
          </Field>
        </div>
        <Button
          type="submit"
          variant="primary"
          className="self-end"
          disabled={!ready || busy || create.isPending}
        >
          <Archive className="size-4" />
          Создать архив
        </Button>
      </form>
    </Card>
  );
}

/** Архивы и установщики: скачать, загрузить с другого стенда, импортировать, удалить */
function FilesCard({ blocks, busy }: BlocksProps) {
  const files = useFiles();
  const upload = useUploadArchive();
  const remove = useDeleteFile();
  const input = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState<string | null>(null);

  return (
    <Card
      title="Архивы и установщики"
      description="Архив с другого компьютера загрузи сюда, затем импортируй: добавится только то, чего на стенде нет."
      action={
        <>
          <input
            ref={input}
            type="file"
            accept=".cexp"
            aria-label="Файл архива"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) {
                upload.mutate(file);
              }
              event.target.value = "";
            }}
          />
          <Button disabled={upload.isPending} onClick={() => input.current?.click()}>
            <Upload className="size-4" />
            {upload.progress !== null
              ? `Загрузка ${Math.round(upload.progress * 100)}%`
              : "Загрузить архив"}
          </Button>
        </>
      }
    >
      {files.isError ? <InlineNotice>{files.error.message}</InlineNotice> : null}
      {remove.isError ? <InlineNotice>{remove.error.message}</InlineNotice> : null}
      {files.data?.length === 0 ? (
        <p className="text-sm text-faint">Архивов пока нет: создай архив или загрузи его.</p>
      ) : null}
      <ul aria-label="Файлы" className="flex flex-col">
        {files.data?.map((file) => (
          <FileRow
            key={file.name}
            file={file}
            busy={busy}
            onImport={() => setImporting(file.name)}
            onDelete={() => remove.mutate(file.name)}
          />
        ))}
      </ul>
      <ImportDialog
        archive={importing}
        blocks={blocks}
        busy={busy}
        onClose={() => setImporting(null)}
      />
    </Card>
  );
}

interface FileRowProps {
  readonly file: StoredFile;
  readonly busy: boolean;
  readonly onImport: () => void;
  readonly onDelete: () => void;
}

function FileRow({ file, busy, onImport, onDelete }: FileRowProps) {
  const Icon = file.kind === "archive" ? FileArchive : Package;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-2 first:border-t-0">
      <Icon className="size-4 shrink-0 text-faint" aria-hidden />
      <div className="flex min-w-56 flex-1 flex-col">
        <span className="font-mono text-sm break-all">{file.name}</span>
        <span className="text-xs text-faint">
          {file.kind === "archive" ? "Архив данных" : "Установщик"} · {formatSize(file.size)} ·{" "}
          {dateTimeFormat.format(file.modified)}
        </span>
      </div>
      <div className="ml-auto flex items-center gap-2">
        {file.kind === "archive" ? (
          <Button disabled={busy} onClick={onImport}>
            Импорт…
          </Button>
        ) : null}
        <a
          href={fileUrl(file.name)}
          download={file.name}
          aria-label={`Скачать ${file.name}`}
          title="Скачать"
          className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-ink"
        >
          <Download className="size-4" />
        </a>
        <Confirm
          trigger={
            <IconButton
              label={busy ? "Удалить можно после текущего задания" : `Удалить ${file.name}`}
              disabled={busy}
            >
              <Trash2 className="size-4" />
            </IconButton>
          }
          title="Удалить файл?"
          description={`${file.name} удалится с диска без возможности восстановления.`}
          confirmLabel="Удалить"
          onConfirm={onDelete}
        />
      </div>
    </li>
  );
}

/** Сборка установщика для переноса «Осьминога» на другой компьютер с Windows */
function InstallerCard({ busy }: { readonly busy: boolean }) {
  const source = useInstallerSource();
  const files = useFiles();
  const create = useCreateJob();
  const [archive, setArchive] = useState("");
  const archives = files.data?.filter((file) => file.kind === "archive") ?? [];

  return (
    <Card
      title="Установщик"
      description="Один zip с кодом, установщиком и, по желанию, архивом данных. На другом компьютере распакуй его и запусти install.cmd: он поставит Docker Desktop, предложит выбрать блоки и перенесёт данные."
    >
      {source.isPending ? <p className="text-sm text-faint">Смотрю, что в репозитории…</p> : null}
      {source.isError ? <InlineNotice>{source.error.message}</InlineNotice> : null}
      {source.data && !source.data.available ? (
        <InlineNotice tone="info">{source.data.error}</InlineNotice>
      ) : null}
      {source.data?.available ? (
        <>
          <p className="text-sm text-muted">
            Код из коммита <code>{source.data.commit}</code>
          </p>
          {source.data.changes.length ? <ChangesNotice changes={source.data.changes} /> : null}
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Данные внутри" className="min-w-64 flex-1">
              {(control) => (
                <Select
                  {...control}
                  value={archive}
                  onChange={(event) => setArchive(event.target.value)}
                >
                  <option value="">Без данных</option>
                  {archives.map((file) => (
                    <option key={file.name} value={file.name}>
                      {file.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Button
              variant="primary"
              disabled={busy || create.isPending}
              onClick={() => create.mutate({ kind: "installer", archive: archive || null })}
            >
              <PackagePlus className="size-4" />
              Собрать установщик
            </Button>
          </div>
        </>
      ) : null}
    </Card>
  );
}
