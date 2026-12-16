import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { developmentKeys } from "./hooks";
import { type RunFilter, runsApi } from "./runsApi";

export const runKeys = {
  all: [...developmentKeys.all, "runs"] as const,
  list: (filter: RunFilter) => [...runKeys.all, "list", filter] as const,
  detail: (id: string) => [...runKeys.all, "detail", id] as const,
};

/** Пока запуск идёт, ход перечитывается чаще, в ожидании решения — только при возврате в окно */
const RUNNING_POLL_MS = 2000;
const LIST_POLL_MS = 10_000;

export function useRuns(filter: RunFilter) {
  return useQuery({
    queryKey: runKeys.list(filter),
    queryFn: ({ signal }) => runsApi.list(filter, signal),
    refetchInterval: (query) =>
      query.state.data?.some((run) => run.status === "running") ? LIST_POLL_MS : false,
    refetchOnWindowFocus: true,
  });
}

export function useRun(id: string) {
  return useQuery({
    queryKey: runKeys.detail(id),
    queryFn: ({ signal }) => runsApi.read(id, signal),
    refetchInterval: (query) => (query.state.data?.status === "running" ? RUNNING_POLL_MS : false),
    refetchOnWindowFocus: true,
  });
}

function useRefreshRuns() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: runKeys.all });
}

const showError = (error: Error) => toast.error(error.message);

export function useDecision(id: string) {
  const refresh = useRefreshRuns();
  return useMutation({
    mutationFn: (decision: "approve" | "cancel" | "resolved") => runsApi.decide(id, decision),
    onSuccess: refresh,
    onError: async (error) => {
      // 409: запуск уже ушёл дальше — показываем актуальное состояние
      showError(error);
      await refresh();
    },
  });
}

export function useRequestReview(id: string) {
  const refresh = useRefreshRuns();
  return useMutation({
    mutationFn: ({ requestId, feedback }: { requestId: string; feedback: string }) =>
      runsApi.requestReview(id, requestId, feedback),
    onSuccess: async () => {
      toast.success("Проверка запущена заново");
      await refresh();
    },
    onError: showError,
  });
}

export function useCompletion(id: string) {
  return useMutation({
    mutationFn: (pullRequestUrl: string) => runsApi.completion(id, pullRequestUrl),
    onError: showError,
  });
}
