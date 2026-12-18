import { useQuery } from "@tanstack/react-query";

import { useSectionMutation } from "@/api/mutations";

import { foldersApi } from "./foldersApi";
import { developmentKeys } from "./hooks";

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

/**
 * Сведения о репозитории в папке для подстановки remote и основной ветки. Подстановка
 * необязательна: при сбое форма оставляет поля как есть, без уведомления
 */
export function useRepositoryInfo() {
  return useSectionMutation((path: string) => foldersApi.info(path), { silent: true });
}
