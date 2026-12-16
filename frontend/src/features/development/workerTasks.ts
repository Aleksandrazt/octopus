import { z } from "zod";

import { gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";

/** Задача Worker завершилась ошибкой: текст пришёл из Execution Worker */
export class WorkerTaskError extends Error {
  readonly retryable = false;
}

const acceptedSchema = z.object({ id: z.uuid() });
const stateSchema = z.object({
  id: z.uuid(),
  status: z.enum(["queued", "running", "succeeded", "failed"]),
  result: z.unknown().optional(),
  error: z.string().nullable().optional(),
});

/** Пауза между опросами состояния задачи */
export const POLL_INTERVAL_MS = 800;
/** Дольше ждать нет смысла: операции Git и чтение файлов идут секунды */
const WAIT_LIMIT_MS = 5 * 60_000;

/** Пауза между опросами, прерываемая сигналом */
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason as Error);
      return;
    }
    const abort = () => {
      clearTimeout(timer);
      reject(signal?.reason as Error);
    };
    // Слушатель снимается после паузы, иначе за долгий опрос они копятся на сигнале
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

export interface WorkerTaskOptions {
  readonly signal?: AbortSignal;
  /** Для тестов: опрос без пауз */
  readonly intervalMs?: number;
}

/** Отправляет задачу Worker через Gateway и ждёт результат, проверяя его схемой */
export class WorkerTasks {
  constructor(
    private readonly client: HttpClient,
    private readonly intervalMs = POLL_INTERVAL_MS,
  ) {}

  async run<T extends z.ZodType>(
    type: string,
    input: Record<string, unknown>,
    schema: T,
    options: WorkerTaskOptions = {},
  ): Promise<z.output<T>> {
    const { signal } = options;
    const interval = options.intervalMs ?? this.intervalMs;
    const id = crypto.randomUUID();
    await this.client.put(`/tasks/${id}`, acceptedSchema, { body: { type, input }, signal });
    const deadline = Date.now() + WAIT_LIMIT_MS;
    for (;;) {
      const state = await this.client.get(`/tasks/${id}`, stateSchema, { signal });
      if (state.status === "succeeded") return schema.parse(state.result);
      if (state.status === "failed") {
        throw new WorkerTaskError(state.error || "Worker не выполнил задачу");
      }
      if (Date.now() > deadline) throw new WorkerTaskError("Worker не ответил вовремя");
      await pause(interval, signal);
    }
  }
}

export const workerTasks = new WorkerTasks(gateway);
