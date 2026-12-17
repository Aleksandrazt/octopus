import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { exporterApi, isActive, type Job, type JobRequest } from "./api";

export const exporterKeys = {
  all: ["exporter"] as const,
  blocks: () => [...exporterKeys.all, "blocks"] as const,
  files: () => [...exporterKeys.all, "files"] as const,
  source: () => [...exporterKeys.all, "source"] as const,
  jobs: () => [...exporterKeys.all, "jobs"] as const,
  job: (id: string) => [...exporterKeys.all, "jobs", id] as const,
};

/** Пока задание идёт, его состояние обновляется часто, чтобы итог появился сразу */
const LIVE_REFRESH_MS = 1_000;

export function useBlocks() {
  return useQuery({
    queryKey: exporterKeys.blocks(),
    queryFn: ({ signal }) => exporterApi.blocks(signal),
  });
}

export function useFiles() {
  return useQuery({
    queryKey: exporterKeys.files(),
    queryFn: ({ signal }) => exporterApi.files(signal),
  });
}

export function useInstallerSource() {
  return useQuery({
    queryKey: exporterKeys.source(),
    queryFn: ({ signal }) => exporterApi.installerSource(signal),
  });
}

/** Последние задания; пока одно из них идёт, список обновляется сам */
export function useJobs() {
  return useQuery({
    queryKey: exporterKeys.jobs(),
    queryFn: ({ signal }) => exporterApi.jobs(signal),
    refetchInterval: (query) => (query.state.data?.some(isActive) ? LIVE_REFRESH_MS : false),
  });
}

/** Одно задание, например проверка архива в окне импорта; обновляется, пока идёт */
export function useJob(id: string | null) {
  return useQuery({
    queryKey: exporterKeys.job(id ?? ""),
    queryFn: ({ signal }) => exporterApi.job(id ?? "", signal),
    enabled: id !== null,
    refetchInterval: (query) =>
      query.state.data && isActive(query.state.data) ? LIVE_REFRESH_MS : false,
  });
}

/**
 * Когда задания закончились, перечитать файлы, блоки и состояние кода: выгрузка
 * добавляет архив, сборка — установщик, импорт — установленные данные
 */
export function useRefreshAfterJobs(jobs: ReadonlyArray<Job> | undefined) {
  const queryClient = useQueryClient();
  const running = jobs?.some(isActive) ?? false;
  const wasRunning = useRef(running);
  useEffect(() => {
    if (wasRunning.current && !running) {
      void queryClient.invalidateQueries({ queryKey: exporterKeys.files() });
      void queryClient.invalidateQueries({ queryKey: exporterKeys.blocks() });
      void queryClient.invalidateQueries({ queryKey: exporterKeys.source() });
    }
    wasRunning.current = running;
  }, [running, queryClient]);
}

/** Поставить задание; список заданий сразу показывает его */
export function useCreateJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: JobRequest) => exporterApi.createJob(request),
    onSuccess: (job) => {
      queryClient.setQueryData<Job[]>(exporterKeys.jobs(), (jobs) => [job, ...(jobs ?? [])]);
      queryClient.setQueryData(exporterKeys.job(job.id), job);
    },
    onError: (error: Error) => toast.error(error.message),
  });
}

export function useDeleteFile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => exporterApi.deleteFile(name),
    onSuccess: (_, name) => toast.success(`Удалён ${name}`),
    onError: (error: Error) => toast.error(error.message),
    onSettled: () => queryClient.invalidateQueries({ queryKey: exporterKeys.files() }),
  });
}

/** Загрузка архива с другого стенда с долей отправленного */
export function useUploadArchive() {
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState<number | null>(null);
  const mutation = useMutation({
    mutationFn: (file: File) => exporterApi.upload(file, setProgress),
    onSuccess: (stored) => toast.success(`Загружен ${stored.name}`),
    onError: (error: Error) => toast.error(error.message),
    onSettled: () => {
      setProgress(null);
      return queryClient.invalidateQueries({ queryKey: exporterKeys.files() });
    },
  });
  return { ...mutation, progress };
}
