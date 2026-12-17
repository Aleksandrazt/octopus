import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  type BitrixRef,
  type BoardFilter,
  developmentApi,
  type ProjectDraft,
  type TaskMarks,
  type TaskQueue,
} from "./api";

export const developmentKeys = {
  all: ["development"] as const,
  board: (filter: BoardFilter) => [...developmentKeys.all, "board", filter] as const,
  task: (id: number) => [...developmentKeys.all, "task", id] as const,
  comments: (id: number) => [...developmentKeys.all, "comments", id] as const,
  bitrixGroups: () => [...developmentKeys.all, "bitrix-groups"] as const,
  projects: () => [...developmentKeys.all, "projects"] as const,
  taskMarks: () => [...developmentKeys.all, "task-marks"] as const,
};

/** Задачи в Битрикс24 меняются не из приложения: перечитываем при возврате в окно */
const BITRIX_FRESHNESS = { staleTime: 60_000, refetchOnWindowFocus: true } as const;

/** Вся выборка задач по роли и статусам со сводкой по проектам */
export function useTaskBoard(filter: BoardFilter) {
  return useQuery({
    queryKey: developmentKeys.board(filter),
    queryFn: ({ signal }) => developmentApi.board(filter, signal),
    ...BITRIX_FRESHNESS,
  });
}

export function useTask(id: number) {
  return useQuery({
    queryKey: developmentKeys.task(id),
    queryFn: ({ signal }) => developmentApi.task(id, signal),
    ...BITRIX_FRESHNESS,
  });
}

export function useTaskComments(id: number) {
  return useQuery({
    queryKey: developmentKeys.comments(id),
    queryFn: ({ signal }) => developmentApi.comments(id, signal),
    ...BITRIX_FRESHNESS,
  });
}

/** Проекты Битрикс24, где состоит пользователь: для связи с репозиториями */
export function useBitrixGroups(enabled = true) {
  return useQuery({
    queryKey: developmentKeys.bitrixGroups(),
    queryFn: ({ signal }) => developmentApi.bitrixGroups(signal),
    staleTime: 5 * 60_000,
    enabled,
  });
}

export function useProjects() {
  return useQuery({
    queryKey: developmentKeys.projects(),
    queryFn: ({ signal }) => developmentApi.projects(signal),
  });
}

function useInvalidateProjects() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: developmentKeys.projects() });
}

/** Создаёт репозиторий и сразу задаёт связанные проекты Битрикс24 */
export function useCreateProject() {
  const invalidate = useInvalidateProjects();
  return useMutation({
    mutationFn: async ({ draft, groups }: ProjectSave) => {
      const id = await developmentApi.createProject(draft);
      if (groups.length) await developmentApi.setBitrixGroups(id, groups);
      return id;
    },
    onSuccess: async () => {
      toast.success("Репозиторий добавлен");
      await invalidate();
    },
    onError: (error) => toast.error(error.message),
  });
}

export function useUpdateProject(id: string) {
  const invalidate = useInvalidateProjects();
  return useMutation({
    mutationFn: async ({ draft, groups }: ProjectSave) => {
      await developmentApi.updateProject(id, draft);
      await developmentApi.setBitrixGroups(id, groups);
    },
    onSuccess: async () => {
      toast.success("Изменения сохранены");
      await invalidate();
    },
    onError: (error) => toast.error(error.message),
  });
}

export function useDeleteProject() {
  const invalidate = useInvalidateProjects();
  return useMutation({
    mutationFn: (id: string) => developmentApi.deleteProject(id),
    onSuccess: async () => {
      toast.success("Репозиторий удалён из приложения");
      await invalidate();
    },
    onError: (error) => toast.error(error.message),
  });
}

/** Поля репозитория и полный набор связанных проектов Битрикс24 */
export interface ProjectSave {
  readonly draft: ProjectDraft;
  readonly groups: ReadonlyArray<BitrixRef>;
}

const NO_MARKS: TaskMarks = new Map();

/** Свои отметки очерёдности задач; пока не загрузились, отметок нет, сбой виден в failed */
export function useTaskMarks(): { readonly marks: TaskMarks; readonly failed: boolean } {
  const query = useQuery({
    queryKey: developmentKeys.taskMarks(),
    queryFn: ({ signal }) => developmentApi.taskMarks(signal),
  });
  return { marks: query.data ?? NO_MARKS, failed: query.isError };
}

/** Отметка меняется в списке сразу, при ошибке возвращается прежняя */
export function useSetTaskMark() {
  const queryClient = useQueryClient();
  const key = developmentKeys.taskMarks();
  return useMutation({
    mutationFn: ({ taskId, queue }: { taskId: number; queue: TaskQueue | null }) =>
      developmentApi.setTaskMark(taskId, queue),
    onMutate: async ({ taskId, queue }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<TaskMarks>(key);
      const next = new Map(previous);
      if (queue === null) next.delete(taskId);
      else next.set(taskId, queue);
      queryClient.setQueryData<TaskMarks>(key, next);
      return { previous };
    },
    onError: (error, _variables, context) => {
      queryClient.setQueryData(key, context?.previous);
      toast.error(error.message);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}
