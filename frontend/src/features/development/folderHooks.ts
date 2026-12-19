import { useQuery } from "@tanstack/react-query";

import { useSectionMutation } from "@/api/mutations";

import { foldersApi } from "./foldersApi";
import { developmentKeys } from "./hooks";
import { WorkerTaskError } from "./workerTasks";

const folderKeys = {
  all: [...developmentKeys.all, "folders"] as const,
  list: (path: string | null) => [...folderKeys.all, path ?? ""] as const,
};

/** Папки читаются через Worker, поэтому только пока обзор открыт */
export function useCodeFolders(path: string | null, enabled: boolean) {
  return useQuery({
    queryKey: folderKeys.list(path),
    queryFn: ({ signal }) => foldersApi.list(path, signal),
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

/** Дольше проверку папки не ждём: без Worker сохраняем, как раньше, без проверки */
const FOLDER_CHECK_TIMEOUT_MS = 15_000;

/**
 * Проверяет папку проекта перед сохранением и возвращает причину отказа Worker:
 * папки нет или она вне подключённых папок с кодом. Сбой связи проверку пропускает
 */
export async function folderProblem(path: string): Promise<string | null> {
  try {
    await foldersApi.info(path, AbortSignal.timeout(FOLDER_CHECK_TIMEOUT_MS));
    return null;
  } catch (error) {
    return error instanceof WorkerTaskError ? error.message : null;
  }
}

/**
 * Сведения о репозитории в папке для подстановки remote и основной ветки. Подстановка
 * необязательна: при сбое форма оставляет поля как есть, без уведомления
 */
export function useRepositoryInfo() {
  return useSectionMutation((path: string) => foldersApi.info(path), { silent: true });
}
