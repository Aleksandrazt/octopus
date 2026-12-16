import { ArrowUp, Folder, FolderGit2, FolderOpen } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { InlineNotice } from "@/components/ui/Notice";

import { useCodeFolders } from "./folderHooks";

interface FolderBrowserProps {
  /** С какой папки начать: обычно уже введённый путь или корень */
  readonly start: string | null;
  readonly onPick: (path: string, name: string) => void;
  readonly onClose: () => void;
}

/** Обзор папок с кодом, подключённых к Worker: заходить в папки и выбрать нужную */
export function FolderBrowser({ start, onPick, onClose }: FolderBrowserProps) {
  const [path, setPath] = useState<string | null>(start);
  const listing = useCodeFolders(path, true);
  // Введённый вручную путь мог оказаться вне папок с кодом: тогда начинаем со списка папок
  const failedStart = listing.isError && path !== null && path === start;
  if (failedStart) setPath(null);
  const data = listing.data;
  const current = data?.path ?? path ?? "";
  const name = current.split(/[\\/]/u).filter(Boolean).at(-1) ?? current;

  return (
    <section
      aria-label="Обзор папок"
      className="flex flex-col gap-2 rounded-lg border border-line bg-canvas/60 p-2"
    >
      <div className="flex items-center gap-2">
        <Button
          variant="ghost"
          className="h-7 px-2"
          aria-label="На уровень выше"
          disabled={data?.parent == null}
          onClick={() => setPath(data?.parent || null)}
        >
          <ArrowUp className="size-4" />
        </Button>
        <p className="min-w-0 flex-1 truncate font-mono text-xs text-muted" title={current}>
          {current || "Папки с кодом"}
        </p>
        <Button variant="ghost" className="h-7 px-2 text-xs" onClick={onClose}>
          Скрыть обзор
        </Button>
      </div>
      {listing.isPending ? <p className="px-1 py-2 text-xs text-muted">Читаю папки…</p> : null}
      {listing.isError && !failedStart ? (
        <InlineNotice title="Папки не прочитались">{listing.error.message}</InlineNotice>
      ) : null}
      {data ? (
        <ul aria-label="Папки" className="flex max-h-56 flex-col gap-0.5 overflow-y-auto">
          {data.folders.map((folder) => (
            <li key={folder.path} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPath(folder.path)}
                className="flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-raised"
              >
                {folder.repository ? (
                  <FolderGit2 className="size-4 shrink-0 text-sky-300" />
                ) : (
                  <Folder className="size-4 shrink-0 text-faint" />
                )}
                <span className="truncate">{folder.name}</span>
              </button>
              {folder.repository ? (
                <Button
                  className="h-7 px-2 text-xs"
                  aria-label={`Выбрать ${folder.name}`}
                  onClick={() => onPick(folder.path, folder.name)}
                >
                  Выбрать
                </Button>
              ) : null}
            </li>
          ))}
          {!data.folders.length ? (
            <li className="px-2 py-1 text-xs text-faint">Вложенных папок нет</li>
          ) : null}
          {data.truncated ? (
            <li className="px-2 py-1 text-xs text-faint">Показаны первые 500 папок</li>
          ) : null}
        </ul>
      ) : null}
      {/* Верхний уровень и сама папка с кодом — не репозиторий проекта */}
      {data && data.path !== data.root ? (
        <Button variant="primary" className="self-end" onClick={() => onPick(data.path, name)}>
          <FolderOpen className="size-4" /> Выбрать эту папку
        </Button>
      ) : null}
    </section>
  );
}
