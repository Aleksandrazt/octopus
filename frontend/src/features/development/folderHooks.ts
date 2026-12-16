import { useMutation, useQuery } from "@tanstack/react-query";

import { foldersApi } from "./foldersApi";
import { developmentKeys } from "./hooks";

export const folderKeys = {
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

/** Сведения о репозитории в папке для подстановки remote и основной ветки */
export function useRepositoryInfo() {
  return useMutation({ mutationFn: (path: string) => foldersApi.info(path) });
}
