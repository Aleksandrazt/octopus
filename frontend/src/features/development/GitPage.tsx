import { RefreshCw } from "lucide-react";
import { useParams } from "react-router";

import { IconButton, InlineNotice, PageTitle } from "@/components/ui";
import { cn } from "@/lib/cn";

import { DevelopmentLayout } from "./DevelopmentLayout";
import { BranchesCard } from "./GitBranchesCard";
import { CleanupCard } from "./GitCleanupCard";
import { useGitStatus, useRefreshGit } from "./gitHooks";
import { StashCard } from "./GitStashCard";
import { ChangesCard, SyncCard } from "./GitSyncCard";
import { useProjects } from "./hooks";
import { ProjectPicker } from "./ProjectPicker";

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
        <div className="min-w-48 flex-1">
          <PageTitle variant="compact" className="truncate">
            {project?.name ?? "Репозиторий"}
          </PageTitle>
          <p className="truncate font-mono text-xs text-muted">{project?.localPath}</p>
        </div>
        <IconButton label="Обновить" onClick={() => void refresh()} disabled={status.isFetching}>
          <RefreshCw className={cn("size-4", status.isFetching && "animate-spin")} />
        </IconButton>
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
