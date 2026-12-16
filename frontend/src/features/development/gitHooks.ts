import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  type GitBranch,
  type GitStash,
  type GitWriteResult,
  gitApi,
  type StashAction,
} from "./gitApi";
import { developmentKeys } from "./hooks";

export const gitKeys = {
  all: [...developmentKeys.all, "git"] as const,
  project: (projectId: string) => [...gitKeys.all, projectId] as const,
  status: (projectId: string) => [...gitKeys.project(projectId), "status"] as const,
  branches: (projectId: string) => [...gitKeys.project(projectId), "branches"] as const,
  merged: (projectId: string, base: string) =>
    [...gitKeys.project(projectId), "merged", base] as const,
  stashes: (projectId: string) => [...gitKeys.project(projectId), "stashes"] as const,
};

/** Чтение идёт через Worker: перечитываем по кнопке и после операций, а не при каждом фокусе */
const GIT_READ = { staleTime: 30_000, refetchOnWindowFocus: false } as const;

export function useGitStatus(projectId: string) {
  return useQuery({
    ...GIT_READ,
    queryKey: gitKeys.status(projectId),
    queryFn: ({ signal }) => gitApi.status(projectId, signal),
  });
}

export function useGitBranches(projectId: string) {
  return useQuery({
    ...GIT_READ,
    queryKey: gitKeys.branches(projectId),
    queryFn: ({ signal }) => gitApi.branches(projectId, signal),
  });
}

export function useMergedBranches(projectId: string, base: string) {
  return useQuery({
    ...GIT_READ,
    queryKey: gitKeys.merged(projectId, base),
    queryFn: ({ signal }) => gitApi.mergedInto(projectId, base, signal),
    enabled: Boolean(base),
  });
}

export function useGitStashes(projectId: string) {
  return useQuery({
    ...GIT_READ,
    queryKey: gitKeys.stashes(projectId),
    queryFn: ({ signal }) => gitApi.stashes(projectId, signal),
  });
}

export function useRefreshGit(projectId: string) {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: gitKeys.project(projectId) });
}

const OUTCOME_MESSAGES = {
  completed: (done: string) => toast.success(done),
  conflict: () => toast.warning("Git остановился на конфликте: разреши его в редакторе"),
  awaiting_manual_commit: () => toast.info("Изменения подготовлены, коммит за тобой"),
} as const satisfies Record<GitWriteResult["outcome"], (done: string) => unknown>;

/** Операция записи: сообщение об исходе и перечитывание состояния репозитория */
function useGitWrite<T>(
  projectId: string,
  run: (input: T) => Promise<GitWriteResult>,
  done: string,
) {
  const refresh = useRefreshGit(projectId);
  return useMutation({
    mutationFn: run,
    onSuccess: (result) => OUTCOME_MESSAGES[result.outcome](done),
    onError: (error) => toast.error(error.message),
    onSettled: refresh,
  });
}

export function useFetch(projectId: string) {
  return useGitWrite(projectId, () => gitApi.fetch(projectId), "Обновления получены");
}

export function usePull(projectId: string) {
  return useGitWrite(
    projectId,
    (branch: string) => gitApi.pull(projectId, branch),
    "Ветка обновлена",
  );
}

export function usePush(projectId: string) {
  return useGitWrite(
    projectId,
    (branch: string) => gitApi.push(projectId, branch),
    "Ветка отправлена",
  );
}

export function useSwitchBranch(projectId: string) {
  return useGitWrite(
    projectId,
    (branch: string) => gitApi.switchTo(projectId, branch),
    "Ветка переключена",
  );
}

export function useCreateBranch(projectId: string) {
  return useGitWrite(
    projectId,
    (branch: string) => gitApi.createBranch(projectId, branch),
    "Ветка создана",
  );
}

export function useStash(projectId: string) {
  return useGitWrite(
    projectId,
    ({ message, includeUntracked }: { message: string; includeUntracked: boolean }) =>
      gitApi.stash(projectId, message, includeUntracked),
    "Изменения убраны в stash",
  );
}

const STASH_DONE = {
  stash_apply: "Stash применён",
  stash_pop: "Stash применён и удалён",
  stash_drop: "Stash удалён",
} as const satisfies Record<StashAction, string>;

export function useChangeStash(projectId: string) {
  const refresh = useRefreshGit(projectId);
  return useMutation({
    mutationFn: ({ action, entry }: { action: StashAction; entry: GitStash }) =>
      gitApi.changeStash(projectId, action, entry),
    onSuccess: (result, { action }) => OUTCOME_MESSAGES[result.outcome](STASH_DONE[action]),
    onError: (error) => toast.error(error.message),
    onSettled: refresh,
  });
}

/**
 * Удаляет выбранные записи stash по одной от старших номеров к младшим:
 * так номера ещё не удалённых записей не сдвигаются, а Worker сверяет хеш каждой
 */
export function useDropStashes(projectId: string) {
  const refresh = useRefreshGit(projectId);
  return useMutation({
    mutationFn: async (entries: ReadonlyArray<GitStash>): Promise<CleanupReport> => {
      const deleted: string[] = [];
      const failed: { name: string; reason: string }[] = [];
      for (const entry of [...entries].sort((left, right) => right.index - left.index)) {
        try {
          await gitApi.changeStash(projectId, "stash_drop", entry);
          deleted.push(entry.subject);
        } catch (error) {
          failed.push({ name: entry.subject, reason: (error as Error).message });
        }
      }
      return { deleted, failed };
    },
    onSuccess: ({ deleted, failed }) => {
      if (deleted.length) toast.success(`Удалено записей stash: ${deleted.length}`);
      if (failed.length) toast.error(`Не удалось удалить записей stash: ${failed.length}`);
    },
    onSettled: refresh,
  });
}

/** Итог пакетного удаления: удалённые ветки и отказы с причиной */
export interface CleanupReport {
  readonly deleted: ReadonlyArray<string>;
  readonly failed: ReadonlyArray<{ readonly name: string; readonly reason: string }>;
}

/**
 * Удаляет слитые ветки по одной: каждую Worker проверяет заново,
 * поэтому отказ по одной ветке не мешает остальным
 */
export function useDeleteMerged(projectId: string) {
  const refresh = useRefreshGit(projectId);
  return useMutation({
    mutationFn: async ({
      branches,
      base,
    }: {
      branches: ReadonlyArray<GitBranch>;
      base: string;
    }): Promise<CleanupReport> => {
      const deleted: string[] = [];
      const failed: { name: string; reason: string }[] = [];
      for (const branch of branches) {
        try {
          await gitApi.deleteMerged(projectId, branch, base);
          deleted.push(branch.name);
        } catch (error) {
          failed.push({ name: branch.name, reason: (error as Error).message });
        }
      }
      return { deleted, failed };
    },
    onSuccess: ({ deleted, failed }) => {
      if (deleted.length) toast.success(`Удалено веток: ${deleted.length}`);
      if (failed.length) toast.error(`Не удалось удалить веток: ${failed.length}`);
    },
    onSettled: refresh,
  });
}
