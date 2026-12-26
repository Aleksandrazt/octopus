import { Download, FileArchive, Package, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";

import { Button, CardSection, Confirm, IconButton, InlineNotice } from "@/components/ui";
import { formatSize } from "@/lib/size";

import { fileUrl, type DataBlock, type StoredFile } from "./api";
import { useDeleteFile, useFiles, useUploadArchive } from "./hooks";
import { ImportDialog } from "./ImportDialog";
import { dateTimeFormat } from "./labels";

export interface BlocksProps {
  readonly blocks: ReadonlyArray<DataBlock>;
  readonly busy: boolean;
}

/** Архивы и установщики: скачать, загрузить с другого стенда, импортировать, удалить */
export function FilesCard({ blocks, busy }: BlocksProps) {
  const files = useFiles();
  const upload = useUploadArchive();
  const remove = useDeleteFile();
  const input = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState<string | null>(null);

  return (
    <CardSection
      title="Архивы и установщики"
      description="Архив с другого компьютера загрузи сюда, затем импортируй. Чего на стенде нет, добавится, а для отличающихся записей выберешь, чью версию оставить."
      actions={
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
    </CardSection>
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
          subject={file.name}
          description="Удалится с диска без возможности восстановления."
          confirmLabel="Удалить"
          onConfirm={onDelete}
        />
      </div>
    </li>
  );
}
