import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { envApi, type EnvSetDraft } from "./envApi";
import { developmentKeys } from "./hooks";

export const envKeys = {
  all: [...developmentKeys.all, "env"] as const,
  list: (projectId: string) => [...envKeys.all, projectId] as const,
};

/** Открытое содержимое набора не держим в кэше мутаций */
const NO_CACHE = { gcTime: 0 } as const;

export function useEnvSets(projectId: string) {
  return useQuery({
    queryKey: envKeys.list(projectId),
    queryFn: ({ signal }) => envApi.list(projectId, signal),
  });
}

function useInvalidateEnv() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: envKeys.all });
}

const showError = (error: Error) => toast.error(error.message);

export function useCreateEnvSet(projectId: string) {
  const invalidate = useInvalidateEnv();
  return useMutation({
    ...NO_CACHE,
    mutationFn: (draft: EnvSetDraft) => envApi.create(projectId, draft),
    onSuccess: async () => {
      toast.success("Набор сохранён");
      await invalidate();
    },
    onError: showError,
  });
}

export function useUpdateEnvSet() {
  const invalidate = useInvalidateEnv();
  return useMutation({
    ...NO_CACHE,
    mutationFn: ({ id, changes }: { id: string; changes: Partial<EnvSetDraft> }) =>
      envApi.update(id, changes),
    onSuccess: async () => {
      toast.success("Набор обновлён");
      await invalidate();
    },
    onError: showError,
  });
}

export function useDeleteEnvSet() {
  const invalidate = useInvalidateEnv();
  return useMutation({
    mutationFn: (id: string) => envApi.remove(id),
    onSuccess: async () => {
      toast.success("Набор удалён");
      await invalidate();
    },
    onError: showError,
  });
}

/** Значения открываются только по просьбе и живут в состоянии мутации */
export function useRevealEnvSet() {
  return useMutation({
    ...NO_CACHE,
    mutationFn: (id: string) => envApi.reveal(id),
    onError: showError,
  });
}

/** Копия набора в другой проект: содержимое читается и сразу сохраняется заново */
export function useCopyEnvSet() {
  const invalidate = useInvalidateEnv();
  return useMutation({
    ...NO_CACHE,
    mutationFn: async ({
      id,
      projectId,
      name,
      target,
    }: {
      id: string;
      projectId: string;
      name: string;
      target: string;
    }) => envApi.create(projectId, { name, target, content: await envApi.reveal(id) }),
    onSuccess: async () => {
      toast.success("Набор скопирован");
      await invalidate();
    },
    onError: showError,
  });
}

export function useCaptureEnv(projectId: string) {
  const invalidate = useInvalidateEnv();
  return useMutation({
    mutationFn: ({ name, target }: { name: string; target: string }) =>
      envApi.capture(projectId, name, target),
    onSuccess: async (result) => {
      toast.success(`${result.target} сохранён в набор: переменных ${result.keys.length}`);
      await invalidate();
    },
    onError: showError,
  });
}

export function useApplyEnv(projectId: string) {
  return useMutation({
    mutationFn: ({ id, target }: { id: string; target: string }) =>
      envApi.apply(projectId, id, target),
    onSuccess: (result) =>
      toast.success(
        `${result.target} записан: переменных ${result.keys.length}, было ${result.previousKeys.length}`,
      ),
    onError: showError,
  });
}

export function useCompareEnv(projectId: string) {
  return useMutation({ mutationFn: () => envApi.compare(projectId), onError: showError });
}
