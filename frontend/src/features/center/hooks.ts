import { useQuery } from "@tanstack/react-query";

import { useSectionMutation } from "@/api/mutations";

import {
  monitoringApi,
  projectsApi,
  roadmapApi,
  type LogFilters,
  type NewTask,
  type Roadmap,
  type TaskChanges,
} from "./api";
import { useBoard } from "./board";
import { applyChange } from "./tasks";

/** Общее начало ключей планов: правка любой доски перечитывает и списки проектов */
const ROADMAP_KEY = ["roadmap"] as const;
const PROJECTS_KEY = [...ROADMAP_KEY, "projects"] as const;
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

/** Ключ данных доски: командного центра или проекта */
function boardKey(projectId: string | null) {
  return projectId ? [...PROJECTS_KEY, projectId] : ROADMAP_KEY;
}

export function useProjects() {
  return useQuery({
    queryKey: PROJECTS_KEY,
    queryFn: ({ signal }) => projectsApi.list(signal),
    refetchOnWindowFocus: true,
  });
}

export function useProject(id: string) {
  return useQuery({
    queryKey: boardKey(id),
    queryFn: ({ signal }) => projectsApi.read(id, signal),
    refetchOnWindowFocus: true,
  });
}

export function useCreateProject() {
  return useSectionMutation((name: string) => projectsApi.create(name), {
    invalidate: PROJECTS_KEY,
  });
}

export function useRenameProject(id: string) {
  return useSectionMutation((name: string) => projectsApi.rename(id, name), {
    invalidate: PROJECTS_KEY,
  });
}

/** Перечитывается только список: данных удалённого проекта больше нет */
export function useDeleteProject() {
  return useSectionMutation((id: string) => projectsApi.remove(id), {
    invalidate: { queryKey: PROJECTS_KEY, exact: true },
  });
}

export function useAddArea(projectId: string) {
  return useSectionMutation((title: string) => projectsApi.addArea(projectId, title), {
    invalidate: PROJECTS_KEY,
  });
}

export function useRenameArea(projectId: string) {
  return useSectionMutation(
    ({ area, title }: { area: string; title: string }) =>
      projectsApi.renameArea(projectId, area, title),
    { invalidate: PROJECTS_KEY },
  );
}

export function useDeleteArea(projectId: string) {
  return useSectionMutation((area: string) => projectsApi.removeArea(projectId, area), {
    invalidate: PROJECTS_KEY,
  });
}

export function useCreateTask() {
  const { projectId } = useBoard();
  return useSectionMutation((task: NewTask) => roadmapApi.create(task, projectId), {
    invalidate: ROADMAP_KEY,
  });
}

interface Change {
  readonly id: string;
  readonly changes: TaskChanges;
}

/** Правка записи с мгновенным откликом; при ошибке кэш возвращается к ответу сервера */
export function useUpdateTask() {
  const queryKey = boardKey(useBoard().projectId);
  return useSectionMutation(({ id, changes }: Change) => roadmapApi.update(id, changes), {
    invalidate: ROADMAP_KEY,
    optimistic: {
      queryKey,
      update: (roadmap: Roadmap | undefined, { id, changes }: Change) =>
        roadmap && { ...roadmap, tasks: [...applyChange(roadmap.tasks, id, changes)] },
    },
  });
}

export function useRemoveTask() {
  const queryKey = boardKey(useBoard().projectId);
  return useSectionMutation((id: string) => roadmapApi.remove(id), {
    invalidate: ROADMAP_KEY,
    optimistic: {
      queryKey,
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
  const { projectId } = useBoard();
  return useSectionMutation(() =>
    projectId ? projectsApi.exportMarkdown(projectId) : roadmapApi.exportMarkdown(),
  );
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
