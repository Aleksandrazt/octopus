import {
  ArrowDown,
  ArrowUp,
  Archive,
  Check,
  CloudDownload,
  GitBranch as BranchIcon,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useParams } from "react-router";

import { Button } from "@/components/ui/Button";
import { Confirm } from "@/components/ui/Dialog";
import { Input, Select } from "@/components/ui/Field";
import { InlineNotice } from "@/components/ui/Notice";
import { cn } from "@/lib/cn";

import { DevelopmentLayout } from "./DevelopmentLayout";
import { defaultBase, type GitBranch, type GitStatus } from "./gitApi";
import {
  type CleanupReport,
  useChangeStash,
  useDropStashes,
  useCreateBranch,
  useDeleteMerged,
  useFetch,
  useGitBranches,
  useGitStashes,
  useGitStatus,
  useMergedBranches,
  usePull,
  usePush,
  useRefreshGit,
  useStash,
  useSwitchBranch,
} from "./gitHooks";
import { useProjects } from "./hooks";
import { ProjectPicker } from "./ProjectPicker";

/** Сколько изменённых файлов показывать до «ещё N» */
const VISIBLE_FILES = 15;
/** Имя ветки: без пробелов и символов, которые Git не примет */
const BRANCH_NAME = /^(?!-)(?!.*\.\.)(?!.*\/\/)[\w./-]+(?<![./])$/u;

/** Git репозитория: синхронизация, ветки, очистка слитых и stash */
export function GitPage() {
  const { projectId } = useParams();
  return (
    <DevelopmentLayout>
      <ProjectPicker
        basePath="/development/git"
        projectId={projectId}
        emptyHint="Выбери репозиторий, чтобы управлять его ветками и stash."
      >
        {(id) => <GitPanel key={id} projectId={id} />}
      </ProjectPicker>
    </DevelopmentLayout>
  );
}

function GitPanel({ projectId }: { readonly projectId: string }) {
  const project = useProjects().data?.find((item) => item.id === projectId);
  const status = useGitStatus(projectId);
  const refresh = useRefreshGit(projectId);

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5 p-4 md:p-6">
      <header className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-semibold">{project?.name ?? "Репозиторий"}</h1>
          <p className="truncate font-mono text-xs text-muted">{project?.localPath}</p>
        </div>
        <Button onClick={() => void refresh()} disabled={status.isFetching}>
          <RefreshCw className={cn("size-4", status.isFetching && "animate-spin")} /> Обновить
        </Button>
      </header>

      {status.isPending ? <p className="text-sm text-muted">Читаю состояние репозитория…</p> : null}
      {status.isError ? <InlineNotice>{status.error.message}</InlineNotice> : null}
      {status.data ? (
        <>
          <SyncCard projectId={projectId} status={status.data} />
          <ChangesCard projectId={projectId} status={status.data} />
          <BranchesCard projectId={projectId} status={status.data} />
          <CleanupCard projectId={projectId} status={status.data} />
          <StashCard projectId={projectId} dirty={status.data.dirty} />
        </>
      ) : null}
    </div>
  );
}

function Card({
  title,
  children,
  actions,
}: {
  readonly title: string;
  readonly children: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex flex-col gap-3 rounded-lg border border-line bg-panel p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-sm font-medium">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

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
function SyncCard({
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
    <Card title="Синхронизация">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span className="flex items-center gap-1.5 font-mono">
          <BranchIcon className="size-4 text-sky-300" />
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
          title={`Отправить ${branch ?? ""}?`}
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
        <p className="text-sm text-amber-200">Есть конфликтующие файлы: разреши их в редакторе.</p>
      ) : null}
    </Card>
  );
}

function ChangesCard({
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
        <Check className="size-4 text-emerald-400" /> Рабочее дерево чистое
      </p>
    );
  }
  return (
    <Card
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
          <li key={file.path} className={cn("flex gap-2", file.conflict && "text-amber-200")}>
            <span className="w-5 shrink-0 text-faint">{file.status}</span>
            <span className="min-w-0 break-all">{file.path}</span>
          </li>
        ))}
      </ul>
      {hidden > 0 ? <p className="text-xs text-faint">и ещё {hidden}</p> : null}
    </Card>
  );
}

/** Локальные ветки: переключение и создание новой от текущего коммита */
function BranchesCard({
  projectId,
  status,
}: {
  readonly projectId: string;
  readonly status: GitStatus;
}) {
  const branches = useGitBranches(projectId);
  const switchTo = useSwitchBranch(projectId);
  const create = useCreateBranch(projectId);
  const [name, setName] = useState("");
  const [showRemote, setShowRemote] = useState(false);
  const local = branches.data?.branches.filter((branch) => !branch.remote) ?? [];
  const remote = branches.data?.branches.filter((branch) => branch.remote) ?? [];
  const validName = BRANCH_NAME.test(name.trim());

  return (
    <Card title="Ветки">
      {branches.isPending ? <p className="text-sm text-muted">Загрузка веток…</p> : null}
      {branches.isError ? <InlineNotice>{branches.error.message}</InlineNotice> : null}
      <ul aria-label="Локальные ветки" className="flex flex-col gap-0.5">
        {local.map((branch) => (
          <li
            key={branch.name}
            className="flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-raised/50"
          >
            <span
              className={cn("min-w-0 flex-1 truncate font-mono", branch.current && "text-accent")}
            >
              {branch.name}
            </span>
            {branch.current ? (
              <span className="text-xs text-faint">текущая</span>
            ) : (
              <Button
                className="h-7 px-2 text-xs"
                variant="ghost"
                disabled={status.dirty || switchTo.isPending}
                title={status.dirty ? "Сначала сохрани или убери изменения в stash" : undefined}
                onClick={() => switchTo.mutate(branch.name)}
              >
                Переключиться
              </Button>
            )}
          </li>
        ))}
      </ul>
      {remote.length ? (
        <button
          type="button"
          className="self-start text-xs text-accent hover:underline"
          onClick={() => setShowRemote((value) => !value)}
        >
          {showRemote ? "Скрыть удалённые" : `Удалённые ветки: ${remote.length}`}
        </button>
      ) : null}
      {showRemote ? (
        <ul
          aria-label="Удалённые ветки"
          className="flex flex-col gap-0.5 font-mono text-xs text-muted"
        >
          {remote.map((branch) => (
            <li key={branch.name}>{branch.name}</li>
          ))}
        </ul>
      ) : null}
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (validName) create.mutate(name.trim(), { onSuccess: () => setName("") });
        }}
      >
        <Input
          aria-label="Новая ветка"
          placeholder="feature/новая-ветка от текущего коммита"
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="min-w-56 flex-1 font-mono"
        />
        <Button type="submit" disabled={!validName || create.isPending}>
          Создать ветку
        </Button>
      </form>
    </Card>
  );
}

/** Пакетное удаление веток, уже слитых в выбранную базу */
function CleanupCard({
  projectId,
  status,
}: {
  readonly projectId: string;
  readonly status: GitStatus;
}) {
  const branches = useGitBranches(projectId);
  const local = branches.data?.branches.filter((branch) => !branch.remote) ?? [];
  const [chosenBase, setChosenBase] = useState("");
  const base = chosenBase || defaultBase(local, status.branch);
  const merged = useMergedBranches(projectId, base);
  const remove = useDeleteMerged(projectId);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [report, setReport] = useState<CleanupReport | null>(null);
  const candidates = merged.data?.branches ?? [];
  const picked = candidates.filter((branch) => selected.has(branch.name));
  const allPicked = candidates.length > 0 && picked.length === candidates.length;

  const toggle = (name: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(name)) next.add(name);
      return next;
    });

  return (
    <Card
      title="Очистка слитых веток"
      actions={
        local.length ? (
          <Select
            aria-label="Слиты в"
            value={base}
            onChange={(event) => {
              setChosenBase(event.target.value);
              setSelected(new Set());
            }}
            className="w-auto"
          >
            {local.map((branch) => (
              <option key={branch.name} value={branch.name}>
                слиты в {branch.name}
              </option>
            ))}
          </Select>
        ) : null
      }
    >
      {merged.isPending && base ? <p className="text-sm text-muted">Ищу слитые ветки…</p> : null}
      {merged.isError ? <InlineNotice>{merged.error.message}</InlineNotice> : null}
      {merged.data && !candidates.length ? (
        <p className="text-sm text-muted">
          Лишних веток нет: всё, что слито в {base}, уже удалено.
        </p>
      ) : null}
      {merged.data?.truncated ? (
        <p className="text-sm text-amber-200">
          Список обрезан, удаление недоступно. Удали часть веток вручную.
        </p>
      ) : null}
      {candidates.length ? (
        <>
          <label className="flex items-center gap-2 text-xs text-muted">
            <input
              type="checkbox"
              checked={allPicked}
              onChange={() =>
                setSelected(allPicked ? new Set() : new Set(candidates.map((b) => b.name)))
              }
            />
            Выбрать все ({candidates.length})
          </label>
          <ul aria-label="Слитые ветки" className="flex flex-col gap-0.5">
            {candidates.map((branch: GitBranch) => (
              <li key={branch.name}>
                <label className="flex items-center gap-2 rounded-md px-2 py-1 font-mono text-sm hover:bg-raised/50">
                  <input
                    type="checkbox"
                    checked={selected.has(branch.name)}
                    onChange={() => toggle(branch.name)}
                  />
                  <span className="min-w-0 flex-1 truncate">{branch.name}</span>
                  <span className="text-xs text-faint">{branch.hash.slice(0, 7)}</span>
                </label>
              </li>
            ))}
          </ul>
          <Confirm
            trigger={
              <Button
                variant="danger"
                disabled={!picked.length || remove.isPending || merged.data?.truncated}
                className="self-start"
              >
                <Trash2 className="size-4" />
                {remove.isPending ? "Удаляю…" : `Удалить выбранные (${picked.length})`}
              </Button>
            }
            title={`Удалить веток: ${picked.length}?`}
            description={`Удаляются только локальные ветки, слитые в ${base}. Удалённые ветки на сервере не трогаются.`}
            confirmLabel="Удалить"
            onConfirm={() =>
              remove.mutate(
                { branches: picked, base },
                {
                  onSuccess: (result) => {
                    setReport(result);
                    setSelected(new Set());
                  },
                },
              )
            }
          />
        </>
      ) : null}
      {report?.failed.length ? <CleanupFailures failed={report.failed} noun="веток" /> : null}
    </Card>
  );
}

/** Отказы удаления, собранные по причине: общая причина показывается один раз */
function CleanupFailures({
  failed,
  noun,
}: {
  readonly failed: CleanupReport["failed"];
  /** Что удалялось, в родительном падеже: «веток», «записей stash» */
  readonly noun: string;
}) {
  const byReason = new Map<string, CleanupReport["failed"][number][]>();
  for (const item of failed)
    byReason.set(item.reason, [...(byReason.get(item.reason) ?? []), item]);
  return (
    <div className="space-y-2">
      {[...byReason].map(([reason, items]) => (
        <InlineNotice key={reason} title={`Не удалено ${noun}: ${items.length}`}>
          <p>{reason}</p>
          <p className="mt-1 font-mono text-xs text-muted">
            {items.map((item) => item.name).join(", ")}
          </p>
        </InlineNotice>
      ))}
    </div>
  );
}

/** Stash: сохранить изменения с подписью, применить, применить с удалением, удалить */
function StashCard({ projectId, dirty }: { readonly projectId: string; readonly dirty: boolean }) {
  const stashes = useGitStashes(projectId);
  const stash = useStash(projectId);
  const change = useChangeStash(projectId);
  const dropMany = useDropStashes(projectId);
  const [message, setMessage] = useState("");
  const [untracked, setUntracked] = useState(true);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [report, setReport] = useState<CleanupReport | null>(null);
  const entries = stashes.data?.entries ?? [];
  // Выбор по хешу: после обновления списка исчезнувшие записи выпадают сами
  const picked = entries.filter((entry) => selected.has(entry.hash));
  const allPicked = entries.length > 0 && picked.length === entries.length;
  const busy = change.isPending || dropMany.isPending;
  const toggle = (hash: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(hash)) next.delete(hash);
      else next.add(hash);
      return next;
    });

  return (
    <Card title="Stash">
      {dirty ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            stash.mutate(
              { message: message.trim(), includeUntracked: untracked },
              { onSuccess: () => setMessage("") },
            );
          }}
        >
          <Input
            aria-label="Подпись stash"
            placeholder="Подпись, например «эксперимент с кэшем»"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            className="min-w-56 flex-1"
          />
          <label className="flex items-center gap-1.5 text-xs text-muted">
            <input
              type="checkbox"
              checked={untracked}
              onChange={(event) => setUntracked(event.target.checked)}
            />
            с новыми файлами
          </label>
          <Button type="submit" disabled={stash.isPending}>
            <Archive className="size-4" /> Сохранить в stash
          </Button>
        </form>
      ) : null}
      {stashes.isPending ? <p className="text-sm text-muted">Загрузка stash…</p> : null}
      {stashes.isError ? <InlineNotice>{stashes.error.message}</InlineNotice> : null}
      {stashes.data && !entries.length ? <p className="text-sm text-muted">Stash пуст.</p> : null}
      {entries.length > 1 ? (
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-muted">
            <input
              type="checkbox"
              checked={allPicked}
              onChange={() =>
                setSelected(allPicked ? new Set() : new Set(entries.map((entry) => entry.hash)))
              }
            />
            Выбрать все ({entries.length})
          </label>
          <Confirm
            trigger={
              <Button
                variant="danger"
                className="h-7 px-2 text-xs"
                disabled={!picked.length || busy}
              >
                <Trash2 className="size-3.5" />
                {dropMany.isPending ? "Удаляю…" : `Удалить выбранные (${picked.length})`}
              </Button>
            }
            title={`Удалить записей stash: ${picked.length}?`}
            description="Выбранные записи удалятся без возможности восстановить."
            confirmLabel="Удалить"
            onConfirm={() =>
              dropMany.mutate(picked, {
                onSuccess: (result) => {
                  setReport(result);
                  setSelected(new Set());
                },
              })
            }
          />
        </div>
      ) : null}
      <ul aria-label="Записи stash" className="flex flex-col gap-1">
        {entries.map((entry) => (
          <li
            key={entry.hash}
            className="flex flex-wrap items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-raised/50"
          >
            {entries.length > 1 ? (
              <input
                type="checkbox"
                aria-label={`Выбрать «${entry.subject}»`}
                checked={selected.has(entry.hash)}
                onChange={() => toggle(entry.hash)}
              />
            ) : null}
            <span className="font-mono text-xs text-faint">{`stash@{${entry.index}}`}</span>
            <span className="min-w-0 flex-1 truncate">{entry.subject}</span>
            <Button
              className="h-7 px-2 text-xs"
              variant="ghost"
              disabled={dirty || busy}
              title={dirty ? "Сначала сохрани текущие изменения" : undefined}
              onClick={() => change.mutate({ action: "stash_apply", entry })}
            >
              Применить
            </Button>
            <Button
              className="h-7 px-2 text-xs"
              variant="ghost"
              disabled={dirty || busy}
              onClick={() => change.mutate({ action: "stash_pop", entry })}
            >
              Применить и удалить
            </Button>
            <Confirm
              trigger={
                <Button className="h-7 px-2 text-xs" variant="ghost" disabled={busy}>
                  Удалить
                </Button>
              }
              title="Удалить запись stash?"
              description={`«${entry.subject}» удалится без возможности восстановить.`}
              confirmLabel="Удалить"
              onConfirm={() => change.mutate({ action: "stash_drop", entry })}
            />
          </li>
        ))}
      </ul>
      {report?.failed.length ? (
        <CleanupFailures failed={report.failed} noun="записей stash" />
      ) : null}
    </Card>
  );
}
