import {
  Archive,
  ArrowDown,
  ArrowUp,
  Check,
  CloudDownload,
  GitBranch as BranchIcon,
  Upload,
} from "lucide-react";

import { Button, CardSection, Confirm } from "@/components/ui";
import { cn } from "@/lib/cn";

import type { GitStatus } from "./gitApi";
import { useFetch, usePull, usePush, useStash } from "./gitHooks";

/** Сколько изменённых файлов показывать до «ещё N» */
const VISIBLE_FILES = 15;

/**
 * Почему Pull недоступен. Отставание не проверяется: git pull сам получает обновления,
 * а счётчик без свежего Fetch устаревает
 */
function pullHint(status: GitStatus): string | undefined {
  if (!status.upstream) {
    return "Для ветки не настроен upstream: сначала отправь её";
  }
  return status.dirty ? "Сначала сохрани или убери изменения в stash" : undefined;
}

/** Текущая ветка и обмен с remote: fetch, pull только fast-forward, push без перезаписи */
export function SyncCard({
  projectId,
  status,
}: {
  readonly projectId: string;
  readonly status: GitStatus;
}) {
  const fetch = useFetch(projectId);
  const pull = usePull(projectId);
  const push = usePush(projectId);
  const branch = status.branch;
  const busy = fetch.isPending || pull.isPending || push.isPending;

  return (
    <CardSection title="Синхронизация">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span className="flex items-center gap-1.5 font-mono">
          <BranchIcon className="size-4 text-section-development" />
          {branch ?? "detached HEAD"}
        </span>
        <span className="text-muted">
          {status.upstream ? (
            <>
              → <span className="font-mono">{status.upstream}</span>
            </>
          ) : (
            "нет upstream"
          )}
        </span>
        <span className="flex items-center gap-3 tabular-nums text-muted">
          <span title="Коммитов для отправки" className="flex items-center gap-0.5">
            <ArrowUp className="size-3.5" />
            {status.ahead}
          </span>
          <span title="Коммитов для получения" className="flex items-center gap-0.5">
            <ArrowDown className="size-3.5" />
            {status.behind}
          </span>
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => fetch.mutate()} disabled={busy}>
          <CloudDownload className="size-4" /> Fetch
        </Button>
        <Button
          onClick={() => branch && pull.mutate(branch)}
          disabled={busy || !branch || !status.upstream || status.dirty}
          title={pullHint(status)}
        >
          <ArrowDown className="size-4" /> Pull
        </Button>
        <Confirm
          trigger={
            <Button
              variant="primary"
              disabled={busy || !branch || (!!status.upstream && !status.ahead)}
            >
              <Upload className="size-4" /> Push
            </Button>
          }
          title="Отправить ветку?"
          subject={branch ?? undefined}
          description={
            status.upstream
              ? `Коммитов к отправке: ${status.ahead}. Перезапись удалённой ветки не выполняется.`
              : "Ветка будет отправлена в origin и связана с удалённой. Перезапись не выполняется."
          }
          confirmLabel="Отправить"
          onConfirm={() => branch && push.mutate(branch)}
        />
      </div>
      {status.hasConflicts ? (
        <p className="text-sm text-warning">Есть конфликтующие файлы: разреши их в редакторе.</p>
      ) : null}
    </CardSection>
  );
}

export function ChangesCard({
  projectId,
  status,
}: {
  readonly projectId: string;
  readonly status: GitStatus;
}) {
  const stash = useStash(projectId);
  const hidden = status.files.length - VISIBLE_FILES;
  if (!status.dirty) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted">
        <Check className="size-4 text-success" /> Рабочее дерево чистое
      </p>
    );
  }
  return (
    <CardSection
      title={`Изменения: ${status.files.length}${status.truncated ? "+" : ""}`}
      actions={
        <Button
          onClick={() => stash.mutate({ message: "", includeUntracked: true })}
          disabled={stash.isPending}
        >
          <Archive className="size-4" /> Убрать всё в stash
        </Button>
      }
    >
      <ul className="flex flex-col gap-0.5 font-mono text-xs">
        {status.files.slice(0, VISIBLE_FILES).map((file) => (
          <li key={file.path} className={cn("flex gap-2", file.conflict && "text-warning")}>
            <span className="w-5 shrink-0 text-faint">{file.status}</span>
            <span className="min-w-0 break-all">{file.path}</span>
          </li>
        ))}
      </ul>
      {hidden > 0 ? <p className="text-xs text-faint">и ещё {hidden}</p> : null}
    </CardSection>
  );
}
