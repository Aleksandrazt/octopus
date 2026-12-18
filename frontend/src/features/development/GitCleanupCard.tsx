import { Trash2 } from "lucide-react";
import { useState } from "react";

import { Button, CardSection, Confirm, InlineNotice, Select } from "@/components/ui";

import { CleanupFailures } from "./GitCleanupFailures";
import { defaultBase, type GitBranch, type GitStatus } from "./gitApi";
import { type CleanupReport, useDeleteMerged, useGitBranches, useMergedBranches } from "./gitHooks";
import { toggled } from "./selection";

/** Пакетное удаление веток, уже слитых в выбранную базу */
export function CleanupCard({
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

  const toggle = (name: string) => setSelected((current) => toggled(current, name));

  return (
    <CardSection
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
    </CardSection>
  );
}
