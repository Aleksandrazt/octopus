import { useQuery } from "@tanstack/react-query";

import { useSectionMutation } from "@/api/mutations";

import {
  type BitrixRef,
  type BoardFilter,
  developmentApi,
  projectsApi,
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
    queryFn: ({ signal }) => projectsApi.list(signal),
  });
}

/** Создаёт репозиторий и сразу задаёт связанные проекты Битрикс24 */
export function useCreateProject() {
  return useSectionMutation(
    async ({ draft, groups }: ProjectSave) => {
      const id = await projectsApi.create(draft);
      if (groups.length) await projectsApi.setBitrixGroups(id, groups);
      return id;
    },
    { invalidate: developmentKeys.projects(), success: "Репозиторий добавлен" },
  );
}

export function useUpdateProject(id: string) {
  return useSectionMutation(
    async ({ draft, groups }: ProjectSave) => {
      await projectsApi.update(id, draft);
      await projectsApi.setBitrixGroups(id, groups);
    },
    { invalidate: developmentKeys.projects(), success: "Изменения сохранены" },
  );
}

export function useDeleteProject() {
  return useSectionMutation((id: string) => projectsApi.remove(id), {
    invalidate: developmentKeys.projects(),
    success: "Репозиторий удалён из приложения",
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
  const key = developmentKeys.taskMarks();
  return useSectionMutation(
    ({ taskId, queue }: TaskMarkChange) => developmentApi.setTaskMark(taskId, queue),
    { invalidate: key, optimistic: { queryKey: key, update: markTask } },
  );
}

interface TaskMarkChange {
  readonly taskId: number;
  readonly queue: TaskQueue | null;
}

/** Отметки после смены очереди задачи; queue = null снимает отметку */
function markTask(marks: TaskMarks | undefined, { taskId, queue }: TaskMarkChange): TaskMarks {
  const next = new Map(marks);
  if (queue === null) next.delete(taskId);
  else next.set(taskId, queue);
  return next;
}
