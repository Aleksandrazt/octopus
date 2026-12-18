import { useQuery } from "@tanstack/react-query";

import { useSectionMutation } from "@/api/mutations";

import { envApi, type EnvSetDraft } from "./envApi";
import { developmentKeys } from "./hooks";

const envKeys = {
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

export function useCreateEnvSet(projectId: string) {
  return useSectionMutation((draft: EnvSetDraft) => envApi.create({ projectId, ...draft }), {
    ...NO_CACHE,
    invalidate: envKeys.all,
    success: "Набор сохранён",
  });
}

export function useUpdateEnvSet() {
  return useSectionMutation(
    ({ id, changes }: { id: string; changes: Partial<EnvSetDraft> }) => envApi.update(id, changes),
    { ...NO_CACHE, invalidate: envKeys.all, success: "Набор обновлён" },
  );
}

export function useDeleteEnvSet() {
  return useSectionMutation((id: string) => envApi.remove(id), {
    invalidate: envKeys.all,
    success: "Набор удалён",
  });
}

/** Значения открываются только по просьбе и живут в состоянии мутации */
export function useRevealEnvSet() {
  return useSectionMutation((id: string) => envApi.reveal(id), NO_CACHE);
}

interface EnvCopy {
  readonly id: string;
  readonly projectId: string;
  readonly name: string;
  readonly target: string;
}

/** Копия набора в другой проект: содержимое читается и сразу сохраняется заново */
export function useCopyEnvSet() {
  return useSectionMutation(
    async ({ id, projectId, name, target }: EnvCopy) =>
      envApi.create({ projectId, name, target, content: await envApi.reveal(id) }),
    { ...NO_CACHE, invalidate: envKeys.all, success: "Набор скопирован" },
  );
}

export function useCaptureEnv(projectId: string) {
  return useSectionMutation(
    ({ name, target }: { name: string; target: string }) => envApi.capture(projectId, name, target),
    {
      invalidate: envKeys.all,
      success: (_, result) => `${result.target} сохранён в набор: переменных ${result.keys.length}`,
    },
  );
}

export function useApplyEnv(projectId: string) {
  return useSectionMutation(
    ({ id, target }: { id: string; target: string }) => envApi.apply(projectId, id, target),
    {
      success: (_, result) =>
        `${result.target} записан: переменных ${result.keys.length}, было ${result.previousKeys.length}`,
    },
  );
}

export function useCompareEnv(projectId: string) {
  return useSectionMutation(() => envApi.compare(projectId));
}
