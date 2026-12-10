import { QueryClient } from "@tanstack/react-query";

import { ApiError } from "./http";

const MAX_RETRIES = 1;
const STALE_TIME_MS = 30_000;

/** Повторяем только то, что может пройти со второй попытки: 4xx повтор не исправит */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  const retryable = error instanceof ApiError ? error.retryable : false;
  return retryable && failureCount < MAX_RETRIES;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: STALE_TIME_MS, retry: shouldRetry },
      mutations: { retry: false },
    },
  });
}
