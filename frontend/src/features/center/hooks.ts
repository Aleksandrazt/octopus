import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  monitoringApi,
  roadmapApi,
  type LogFilters,
  type NewTask,
  type Roadmap,
  type TaskChanges,
} from "./api";
import { applyChange } from "./tasks";

const ROADMAP_KEY = ["roadmap"] as const;
const MONITORING_KEY = ["monitoring"] as const;
/** Журнал и нагрузка обновляются сами, чтобы видеть запросы и ошибки почти сразу */
const LIVE_REFRESH_MS = 5_000;

export function useRoadmap() {
  return useQuery({
    queryKey: ROADMAP_KEY,
    queryFn: ({ signal }) => roadmapApi.read(signal),
    refetchOnWindowFocus: true,
  });
}

function notifyError(error: Error) {
  toast.error(error.message);
}

export function useCreateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (task: NewTask) => roadmapApi.create(task),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ROADMAP_KEY }),
    onError: notifyError,
  });
}

interface Change {
  readonly id: string;
  readonly changes: TaskChanges;
}

/** Правка записи с мгновенным откликом; при ошибке кэш возвращается к ответу сервера */
export function useUpdateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, changes }: Change) => roadmapApi.update(id, changes),
    onMutate: async (change: Change) => {
      await queryClient.cancelQueries({ queryKey: ROADMAP_KEY });
      queryClient.setQueryData<Roadmap>(ROADMAP_KEY, (roadmap) =>
        roadmap
          ? { ...roadmap, tasks: [...applyChange(roadmap.tasks, change.id, change.changes)] }
          : roadmap,
      );
    },
    onError: notifyError,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ROADMAP_KEY }),
  });
}

export function useRemoveTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => roadmapApi.remove(id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: ROADMAP_KEY });
      queryClient.setQueryData<Roadmap>(ROADMAP_KEY, (roadmap) =>
        roadmap ? { ...roadmap, tasks: roadmap.tasks.filter((task) => task.id_ !== id) } : roadmap,
      );
    },
    onError: notifyError,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ROADMAP_KEY }),
  });
}

/** Скриншоты к записи по одному: так порядок совпадает с выбранным */
export function useAddTaskImages() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, files }: { id: string; files: ReadonlyArray<File> }) => {
      for (const file of files) {
        await roadmapApi.addImage(id, file);
      }
    },
    onError: notifyError,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ROADMAP_KEY }),
  });
}

export function useRemoveTaskImage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (imageId: string) => roadmapApi.removeImage(imageId),
    onError: notifyError,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ROADMAP_KEY }),
  });
}

export function useExportMarkdown() {
  return useMutation({ mutationFn: () => roadmapApi.exportMarkdown(), onError: notifyError });
}

export function useServiceStates() {
  return useQuery({
    queryKey: [...MONITORING_KEY, "services"],
    queryFn: ({ signal }) => monitoringApi.services(signal),
    refetchInterval: LIVE_REFRESH_MS,
  });
}

export function useServiceLog(service: string, filters: LogFilters) {
  return useQuery({
    queryKey: [...MONITORING_KEY, "log", service, filters],
    queryFn: ({ signal }) => monitoringApi.log(service, filters, signal),
    refetchInterval: LIVE_REFRESH_MS,
    placeholderData: (previous) => previous,
  });
}
