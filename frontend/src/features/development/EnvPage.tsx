import { Download, Plus, ScanSearch } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router";

import { Button, InlineNotice, PageTitle } from "@/components/ui";

import { DevelopmentLayout } from "./DevelopmentLayout";
import { CaptureDialog, CopyDialog, CreateDialog, EditDialog } from "./EnvDialogs";
import { ComparisonCard } from "./EnvComparison";
import type { EnvSet } from "./envApi";
import { useCompareEnv, useEnvSets } from "./envHooks";
import { EnvSetCard } from "./EnvSetCard";
import { useProjects } from "./hooks";
import { ProjectPicker } from "./ProjectPicker";

/** Наборы переменных окружения проектов: хранение, подстановка, перенос */
export function EnvPage() {
  const { projectId } = useParams();
  return (
    <DevelopmentLayout>
      <ProjectPicker
        basePath="/development/env"
        projectId={projectId}
        emptyHint="Выбери репозиторий, чтобы увидеть его наборы env."
      >
        {(id) => <EnvPanel key={id} projectId={id} />}
      </ProjectPicker>
    </DevelopmentLayout>
  );
}

type EnvDialog =
  | { kind: "capture" }
  | { kind: "create" }
  | { kind: "edit"; set: EnvSet }
  | { kind: "copy"; set: EnvSet };

function EnvPanel({ projectId }: { readonly projectId: string }) {
  const project = useProjects().data?.find((item) => item.id === projectId);
  const sets = useEnvSets(projectId);
  const compare = useCompareEnv(projectId);
  const [dialog, setDialog] = useState<EnvDialog | null>(null);
  const close = () => setDialog(null);

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5 p-4 md:p-6">
      <header className="flex flex-wrap items-center gap-2">
        {/* Не уже 12rem: кнопки переносятся на новую строку, а не наезжают на название */}
        <div className="min-w-48 flex-1">
          <PageTitle variant="compact" className="truncate">
            {project?.name ?? "Репозиторий"}
          </PageTitle>
          <p className="truncate font-mono text-xs text-muted">{project?.localPath}</p>
        </div>
        <Button onClick={() => compare.mutate()} disabled={compare.isPending}>
          <ScanSearch className="size-4" />
          {compare.isPending ? "Сверяю…" : "Сверить с шаблонами"}
        </Button>
        <Button onClick={() => setDialog({ kind: "capture" })}>
          <Download className="size-4" /> Запомнить текущий
        </Button>
        <Button variant="primary" onClick={() => setDialog({ kind: "create" })}>
          <Plus className="size-4" /> Новый набор
        </Button>
      </header>

      {compare.data ? (
        <ComparisonCard comparison={compare.data} onClose={() => compare.reset()} />
      ) : null}

      <section aria-label="Наборы env" className="flex flex-col gap-3">
        {sets.isPending ? <p className="text-sm text-muted">Загрузка наборов…</p> : null}
        {sets.isError ? <InlineNotice>{sets.error.message}</InlineNotice> : null}
        {sets.data && !sets.data.length ? (
          <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">
            Наборов пока нет. «Запомнить текущий» сохранит настроенный локально .env, «Новый набор»
            — вставленный текст. Значения хранятся зашифрованными в учётных данных.
          </p>
        ) : null}
        {sets.data?.map((set) => (
          <EnvSetCard
            key={set.id}
            set={set}
            projectId={projectId}
            onEdit={() => setDialog({ kind: "edit", set })}
            onCopy={() => setDialog({ kind: "copy", set })}
          />
        ))}
      </section>

      {dialog?.kind === "capture" ? <CaptureDialog projectId={projectId} onClose={close} /> : null}
      {dialog?.kind === "create" ? <CreateDialog projectId={projectId} onClose={close} /> : null}
      {dialog?.kind === "edit" ? <EditDialog set={dialog.set} onClose={close} /> : null}
      {dialog?.kind === "copy" ? <CopyDialog set={dialog.set} onClose={close} /> : null}
    </div>
  );
}
