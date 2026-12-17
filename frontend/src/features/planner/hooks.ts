import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  plannerApi,
  type DayPlan,
  type ItemChanges,
  type ItemDraft,
  type NewItem,
  type RoutineDraft,
} from "./api";

export const plannerKeys = {
  all: ["planner"] as const,
  day: (day: string) => [...plannerKeys.all, "day", day] as const,
  suggestions: () => [...plannerKeys.all, "suggestions"] as const,
  routines: () => [...plannerKeys.all, "routines"] as const,
  templates: () => [...plannerKeys.all, "templates"] as const,
};

/** День не перечитывается при каждом возврате на вкладку */
const DAY_STALE_MS = 60_000;

export function useDayPlan(day: string) {
  return useQuery({
    queryKey: plannerKeys.day(day),
    queryFn: ({ signal }) => plannerApi.day(day, signal),
    staleTime: DAY_STALE_MS,
  });
}

/** Ручная синхронизация календаря дня: ответ сразу подставляется в открытый день */
export function useSyncCalendar(day: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => plannerApi.syncCalendar(day),
    onSuccess: (calendar) => {
      queryClient.setQueryData<DayPlan>(plannerKeys.day(day), (plan) =>
        plan ? { ...plan, calendar } : plan,
      );
      if (calendar.error) {
        toast.error(`Календарь Apple: ${calendar.error}`);
      } else {
        toast.success("Календарь обновлён");
      }
    },
    onError: notifyError,
  });
}

export function useSuggestions() {
  return useQuery({
    queryKey: plannerKeys.suggestions(),
    queryFn: ({ signal }) => plannerApi.suggestions(signal),
  });
}

export function useRoutines(enabled = true) {
  return useQuery({
    queryKey: plannerKeys.routines(),
    queryFn: ({ signal }) => plannerApi.routines(signal),
    enabled,
  });
}

export function useTemplates() {
  return useQuery({
    queryKey: plannerKeys.templates(),
    queryFn: ({ signal }) => plannerApi.templates(signal),
  });
}

/** Правка дела или расписания может затронуть любой день, поэтому перечитываем весь раздел */
function useInvalidatePlanner() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: plannerKeys.all });
}

function notifyError(error: Error) {
  toast.error(error.message);
}

export function useCreateItem() {
  const invalidate = useInvalidatePlanner();
  return useMutation({
    mutationFn: (item: NewItem) => plannerApi.createItem(item),
    onSuccess: invalidate,
    onError: notifyError,
  });
}

export function useUpdateItem() {
  const invalidate = useInvalidatePlanner();
  return useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: ItemChanges }) =>
      plannerApi.updateItem(id, changes),
    onSuccess: invalidate,
    onError: notifyError,
  });
}

export function useDeleteItem() {
  const invalidate = useInvalidatePlanner();
  return useMutation({
    mutationFn: (id: string) => plannerApi.deleteItem(id),
    onSuccess: invalidate,
    onError: notifyError,
  });
}

export function useCreateRoutine() {
  const invalidate = useInvalidatePlanner();
  return useMutation({
    mutationFn: (routine: RoutineDraft) => plannerApi.createRoutine(routine),
    onSuccess: async () => {
      toast.success("Регулярное дело добавлено");
      await invalidate();
    },
    onError: notifyError,
  });
}

export function useUpdateRoutine() {
  const invalidate = useInvalidatePlanner();
  return useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: Partial<RoutineDraft> }) =>
      plannerApi.updateRoutine(id, changes),
    onSuccess: async () => {
      toast.success("Регулярное дело изменено");
      await invalidate();
    },
    onError: notifyError,
  });
}

export function useDeleteRoutine() {
  const invalidate = useInvalidatePlanner();
  return useMutation({
    mutationFn: (id: string) => plannerApi.deleteRoutine(id),
    onSuccess: async () => {
      toast.success("Регулярное дело удалено");
      await invalidate();
    },
    onError: notifyError,
  });
}

/** Заготовки не влияют на дни, поэтому перечитывается только их список */
function useInvalidateTemplates() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: plannerKeys.templates() });
}

export function useCreateTemplate() {
  const invalidate = useInvalidateTemplates();
  return useMutation({
    mutationFn: (template: ItemDraft) => plannerApi.createTemplate(template),
    onSuccess: () => {
      toast.success("Заготовка сохранена в «Мои»");
      return invalidate();
    },
    onError: notifyError,
  });
}

export function useDeleteTemplate() {
  const invalidate = useInvalidateTemplates();
  return useMutation({
    mutationFn: (id: string) => plannerApi.deleteTemplate(id),
    onSuccess: invalidate,
    onError: notifyError,
  });
}
