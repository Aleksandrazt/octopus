import { useQuery } from "@tanstack/react-query";

import { useSectionMutation } from "@/api/mutations";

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

export function useCreateTask() {
  return useSectionMutation((task: NewTask) => roadmapApi.create(task), {
    invalidate: ROADMAP_KEY,
  });
}

interface Change {
  readonly id: string;
  readonly changes: TaskChanges;
}

/** Правка записи с мгновенным откликом; при ошибке кэш возвращается к ответу сервера */
export function useUpdateTask() {
  return useSectionMutation(({ id, changes }: Change) => roadmapApi.update(id, changes), {
    invalidate: ROADMAP_KEY,
    optimistic: {
      queryKey: ROADMAP_KEY,
      update: (roadmap: Roadmap | undefined, { id, changes }: Change) =>
        roadmap && { ...roadmap, tasks: [...applyChange(roadmap.tasks, id, changes)] },
    },
  });
}

export function useRemoveTask() {
  return useSectionMutation((id: string) => roadmapApi.remove(id), {
    invalidate: ROADMAP_KEY,
    optimistic: {
      queryKey: ROADMAP_KEY,
      update: (roadmap: Roadmap | undefined, id: string) =>
        roadmap && { ...roadmap, tasks: roadmap.tasks.filter((task) => task.id_ !== id) },
    },
  });
}

/** Скриншоты к записи по одному: так порядок совпадает с выбранным */
export function useAddTaskImages() {
  return useSectionMutation(
    async ({ id, files }: { id: string; files: ReadonlyArray<File> }) => {
      for (const file of files) {
        await roadmapApi.addImage(id, file);
      }
    },
    { invalidate: ROADMAP_KEY, refreshOnError: true },
  );
}

export function useRemoveTaskImage() {
  return useSectionMutation((imageId: string) => roadmapApi.removeImage(imageId), {
    invalidate: ROADMAP_KEY,
    refreshOnError: true,
  });
}

export function useExportMarkdown() {
  return useSectionMutation(() => roadmapApi.exportMarkdown());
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
