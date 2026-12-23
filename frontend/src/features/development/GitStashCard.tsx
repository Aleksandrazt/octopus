import { Archive, Trash2 } from "lucide-react";
import { useState } from "react";

import { Button, CardSection, Confirm, IconButton, InlineNotice, Input } from "@/components/ui";

import { CleanupFailures } from "./GitCleanupFailures";
import {
  type CleanupReport,
  useChangeStash,
  useDropStashes,
  useGitStashes,
  useStash,
} from "./gitHooks";
import { toggled } from "./selection";

/** Stash: сохранить изменения с подписью, применить, применить с удалением, удалить */
export function StashCard({
  projectId,
  dirty,
}: {
  readonly projectId: string;
  readonly dirty: boolean;
}) {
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
  const toggle = (hash: string) => setSelected((current) => toggled(current, hash));

  return (
    <CardSection title="Stash">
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
              <Button variant="danger" size="sm" disabled={!picked.length || busy}>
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
              size="sm"
              variant="ghost"
              disabled={dirty || busy}
              title={dirty ? "Сначала сохрани текущие изменения" : undefined}
              onClick={() => change.mutate({ action: "stash_apply", entry })}
            >
              Применить
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={dirty || busy}
              onClick={() => change.mutate({ action: "stash_pop", entry })}
            >
              Применить и удалить
            </Button>
            <Confirm
              trigger={
                <IconButton size="sm" label="Удалить" disabled={busy}>
                  <Trash2 className="size-3.5" />
                </IconButton>
              }
              title="Удалить запись stash?"
              subject={entry.subject}
              description="Удалится без возможности восстановить."
              confirmLabel="Удалить"
              onConfirm={() => change.mutate({ action: "stash_drop", entry })}
            />
          </li>
        ))}
      </ul>
      {report?.failed.length ? (
        <CleanupFailures failed={report.failed} noun="записей stash" />
      ) : null}
    </CardSection>
  );
}
