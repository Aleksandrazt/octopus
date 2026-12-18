import { History, RotateCcw, Save } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { InlineNotice } from "@/components/ui/Notice";
import { cn } from "@/lib/cn";
import { ignoreHandled } from "@/lib/promises";

import type { TextVersion } from "./api";
import { useRestoreVersion, useSaveVersion, useVersions } from "./hooks";
import { formatDateTime, VERSION_LABELS } from "./options";
import { type DiffPart, diffWords, htmlToPlain } from "./text";

interface VersionsTabProps {
  readonly publicationId: string;
  /** Текст в редакторе: с ним сравнивается выбранная версия */
  readonly currentText: string;
  readonly flush: () => Promise<void>;
  readonly changeText: (action: () => Promise<void>) => Promise<void>;
}

function versionTitle(version: TextVersion): string {
  return VERSION_LABELS[version.source];
}

/** История текста: сохранить версию, сравнить с текущим как в git diff и вернуть */
export function VersionsTab({ publicationId, currentText, flush, changeText }: VersionsTabProps) {
  const versions = useVersions(publicationId);
  const save = useSaveVersion(publicationId);
  const restore = useRestoreVersion(publicationId);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const items = versions.data ?? [];
  const selected = items.find((item) => item.id === selectedId) ?? items[0];

  const saveVersion = async () => {
    await flush();
    await save.mutateAsync();
  };

  const restoreVersion = async (version: TextVersion) => {
    await changeText(async () => {
      await restore.mutateAsync(version.id);
    });
    toast.success("Текст возвращён к выбранной версии, прежний сохранён в истории");
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <Button disabled={save.isPending} onClick={() => ignoreHandled(saveVersion())}>
          <Save className="size-4" />
          Сохранить версию
        </Button>
        <span className="text-xs text-faint">
          Версии появляются сами перед возвратом, вручную — когда захочешь.
        </span>
      </div>
      {versions.isPending ? <p className="text-muted">Загрузка…</p> : null}
      {versions.isError ? (
        <InlineNotice>Не удалось загрузить версии: {versions.error.message}</InlineNotice>
      ) : null}
      {versions.data && !items.length ? (
        <p className="rounded-xl border border-dashed border-line px-6 py-10 text-center text-sm text-muted">
          <History className="mx-auto mb-2 size-8 text-faint" />
          Версий пока нет.
        </p>
      ) : null}
      {selected ? (
        <div className="grid gap-3 md:grid-cols-[220px_minmax(0,1fr)]">
          <ul aria-label="Версии" className="flex flex-col gap-1">
            {items.map((version) => (
              <li key={version.id}>
                <button
                  type="button"
                  aria-pressed={version.id === selected.id}
                  onClick={() => setSelectedId(version.id)}
                  className={cn(
                    "flex w-full flex-col rounded-md px-2 py-1.5 text-left text-sm hover:bg-raised",
                    version.id === selected.id && "bg-amber-500/15",
                  )}
                >
                  <span>{versionTitle(version)}</span>
                  <span className="text-xs text-faint">{formatDateTime(version.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>
          <section aria-label="Сравнение с текущим текстом" className="flex min-w-0 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs text-muted">
                <span className="rounded bg-red-500/20 px-1 text-red-200 line-through">
                  было в версии
                </span>{" "}
                <span className="rounded bg-emerald-500/20 px-1 text-emerald-200">
                  стало сейчас
                </span>
              </p>
              <Button
                className="ml-auto"
                disabled={restore.isPending}
                onClick={() => ignoreHandled(restoreVersion(selected))}
              >
                <RotateCcw className="size-4" />
                Вернуть эту версию
              </Button>
            </div>
            <Diff before={htmlToPlain(selected.text)} after={htmlToPlain(currentText)} />
          </section>
        </div>
      ) : null}
    </div>
  );
}

function Diff({ before, after }: { readonly before: string; readonly after: string }) {
  if (before === after) {
    return (
      <p className="rounded-xl border border-line bg-panel p-3 text-sm text-muted">
        Версия совпадает с текущим текстом.
      </p>
    );
  }
  return (
    <div
      data-testid="version-diff"
      className="rounded-xl border border-line bg-panel p-3 text-sm leading-relaxed whitespace-pre-wrap"
    >
      {diffWords(before, after).map((part, index) => (
        // Части сравнения не редактируются и не переставляются: порядок и есть ключ
        <DiffChunk key={index} part={part} />
      ))}
    </div>
  );
}

/** Часть сравнения: без изменений, добавленная или убранная */
function DiffChunk({ part }: { readonly part: DiffPart }) {
  if (part.kind === "same") {
    return <span>{part.value}</span>;
  }
  return part.kind === "added" ? (
    <ins className="rounded bg-emerald-500/20 text-emerald-200 no-underline">{part.value}</ins>
  ) : (
    <del className="rounded bg-red-500/20 text-red-200">{part.value}</del>
  );
}
