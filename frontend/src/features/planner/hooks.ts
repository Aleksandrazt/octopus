import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useSectionMutation } from "@/api/mutations";
import { planKeys } from "@/api/planner";

import {
  plannerApi,
  type DayPlan,
  type ItemChanges,
  type ItemDraft,
  type NewItem,
  type RoutineDraft,
} from "./api";

const plannerKeys = {
  ...planKeys,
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
  return useSectionMutation(() => plannerApi.syncCalendar(day), {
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
const WHOLE_PLANNER = { invalidate: plannerKeys.all };
/** Заготовки не влияют на дни, поэтому перечитывается только их список */
const TEMPLATES = { invalidate: plannerKeys.templates() };

export function useCreateItem() {
  return useSectionMutation((item: NewItem) => plannerApi.createItem(item), WHOLE_PLANNER);
}

export function useUpdateItem() {
  return useSectionMutation(
    ({ id, changes }: { id: string; changes: ItemChanges }) => plannerApi.updateItem(id, changes),
    WHOLE_PLANNER,
  );
}

export function useDeleteItem() {
  return useSectionMutation((id: string) => plannerApi.deleteItem(id), WHOLE_PLANNER);
}

export function useCreateRoutine() {
  return useSectionMutation((routine: RoutineDraft) => plannerApi.createRoutine(routine), {
    ...WHOLE_PLANNER,
    success: "Регулярное дело добавлено",
  });
}

export function useUpdateRoutine() {
  return useSectionMutation(
    ({ id, changes }: { id: string; changes: Partial<RoutineDraft> }) =>
      plannerApi.updateRoutine(id, changes),
    { ...WHOLE_PLANNER, success: "Регулярное дело изменено" },
  );
}

export function useDeleteRoutine() {
  return useSectionMutation((id: string) => plannerApi.deleteRoutine(id), {
    ...WHOLE_PLANNER,
    success: "Регулярное дело удалено",
  });
}

export function useCreateTemplate() {
  return useSectionMutation((template: ItemDraft) => plannerApi.createTemplate(template), {
    ...TEMPLATES,
    success: "Заготовка сохранена в «Мои»",
  });
}

export function useDeleteTemplate() {
  return useSectionMutation((id: string) => plannerApi.deleteTemplate(id), TEMPLATES);
}
