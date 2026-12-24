import { Archive, PackagePlus } from "lucide-react";
import { useState } from "react";

import { Button, CardSection, Field, InlineNotice, Input, Select, Spinner } from "@/components/ui";

import { isActive } from "./api";
import {
  useBlocks,
  useCreateJob,
  useFiles,
  useInstallerSource,
  useJobs,
  useRefreshAfterJobs,
} from "./hooks";
import { ChangesNotice } from "./JobResult";
import { blockTitle, MIN_PASSPHRASE_LENGTH } from "./labels";
import { type BlocksProps, FilesCard } from "./ExportFiles";
import { Jobs } from "./ExportJobs";

/**
 * Перенос данных во вкладке командного центра: архивы данных блоков, импорт без дублей
 * и установщик для переноса «Осьминога» на другой компьютер
 */
export function ExporterPanel() {
  const jobs = useJobs();
  const blocks = useBlocks();
  useRefreshAfterJobs(jobs.data);
  const busy = jobs.data?.some(isActive) ?? false;
  return (
    <div className="flex flex-col gap-6">
      {blocks.isError ? (
        <InlineNotice title="Экспортер не отвечает">{blocks.error.message}</InlineNotice>
      ) : null}
      <Jobs jobs={jobs.data ?? []} />
      <ExportCard blocks={blocks.data ?? []} busy={busy} />
      <FilesCard blocks={blocks.data ?? []} busy={busy} />
      <InstallerCard busy={busy} />
    </div>
  );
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
    <CardSection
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
    </CardSection>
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
    <CardSection
      title="Установщик"
      description="Один zip с кодом, установщиком и, по желанию, архивом данных. На другом компьютере распакуй его и запусти install.cmd: откроется окно, где можно выбрать папку, блоки и ярлыки и перенести данные."
    >
      {source.isPending ? (
        <p className="flex items-center gap-2 text-sm text-faint">
          <Spinner />
          Смотрю, что в репозитории…
        </p>
      ) : null}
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
    </CardSection>
  );
}
