import { z } from "zod";

import { gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";

/** Состояния запуска, совпадают с RunStatus в services/workflow */
export const RUN_STATUSES = [
  "running",
  "waiting_for_input",
  "succeeded",
  "recovered",
  "failed",
  "cancelled",
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

const summarySchema = z
  .object({
    run_id: z.uuid(),
    created_at: z.iso.datetime({ offset: true }),
    status: z.enum(RUN_STATUSES),
    step: z.string(),
    project_id: z.uuid(),
    bitrix_task_id: z.number().int(),
    title: z.string().nullable().optional(),
  })
  .transform((run) => ({
    id: run.run_id,
    createdAt: new Date(run.created_at),
    status: run.status,
    step: run.step,
    projectId: run.project_id,
    taskId: run.bitrix_task_id,
    title: run.title ?? null,
  }));

export type RunSummary = z.output<typeof summarySchema>;

const stepResultSchema = z.object({ task_id: z.uuid(), result: z.unknown() });

const runSchema = z
  .object({
    run_id: z.uuid(),
    status: z.enum(RUN_STATUSES),
    step: z.string(),
    task_id: z.uuid().nullable(),
    completed: z.record(z.string(), stepResultSchema),
    error: z.string().nullable(),
    decision: z.string().optional(),
    review_decision: z.string().optional(),
    step_index: z.number().int(),
    pause: z.enum(["manual_action", "merge_conflict", "development_review"]).optional(),
    merge: z.record(z.string(), z.unknown()).optional(),
    project_id: z.uuid().nullable().optional(),
    bitrix_task_id: z.number().int().nullable().optional(),
    title: z.string().nullable().optional(),
  })
  .transform((run) => ({
    id: run.run_id,
    projectId: run.project_id ?? null,
    taskId: run.bitrix_task_id ?? null,
    title: run.title ?? null,
    status: run.status,
    step: run.step,
    completed: run.completed,
    error: run.error,
    pause: run.pause ?? null,
    pauseData: run.merge ?? null,
    stepIndex: run.step_index,
  }));

export type Run = z.output<typeof runSchema>;
export type PauseReason = NonNullable<Run["pause"]>;

const acceptedSchema = z.object({}).passthrough();
const completionSchema = z
  .object({ description: z.string() })
  .transform(({ description }) => description);

export interface RunFilter {
  readonly projectId?: string;
  readonly taskId?: number;
  readonly statuses?: ReadonlyArray<RunStatus>;
}

const HISTORY_LIMIT = 50;

/** Клиент запусков разработки: журнал, ход, решения, повторная проверка и закрытие задачи */
export class RunsApi {
  constructor(private readonly client: HttpClient) {}

  list(filter: RunFilter, signal?: AbortSignal): Promise<RunSummary[]> {
    const query = {
      limit: HISTORY_LIMIT,
      offset: 0,
      project_id: filter.projectId,
      bitrix_task_id: filter.taskId,
      status: filter.statuses ? [...filter.statuses] : undefined,
    };
    return this.client.get("/development/runs", z.array(summarySchema), { query, signal });
  }

  read(id: string, signal?: AbortSignal): Promise<Run> {
    return this.client.get(`/runs/${id}`, runSchema, { signal });
  }

  decide(id: string, decision: "approve" | "cancel" | "resolved"): Promise<unknown> {
    return this.client.put(`/runs/${id}/decision`, acceptedSchema, { body: { decision } });
  }

  /** UUID запроса делает повтор идемпотентным: тот же UUID вернёт ту же проверку */
  requestReview(id: string, requestId: string, feedback: string): Promise<unknown> {
    const body = feedback ? { feedback } : {};
    return this.client.put(`/development/runs/${id}/review/${requestId}`, acceptedSchema, { body });
  }

  completion(id: string, pullRequestUrl: string): Promise<string> {
    const body = { pull_request_url: pullRequestUrl };
    return this.client.post(`/development/runs/${id}/completion`, completionSchema, { body });
  }
}

export const runsApi = new RunsApi(gateway);

/** Строковое поле результата шага, если оно есть */
export function resultText(run: Run, step: string, field: string): string | null {
  const result = run.completed[step]?.result;
  if (result && typeof result === "object" && field in result) {
    const value = (result as Record<string, unknown>)[field];
    return typeof value === "string" ? value : null;
  }
  return null;
}

/** Числовой список из результата шага: коды завершения проверок */
export function resultNumbers(run: Run, step: string, field: string): number[] {
  const result = run.completed[step]?.result;
  if (result && typeof result === "object") {
    const value = (result as Record<string, unknown>)[field];
    if (Array.isArray(value))
      return value.filter((item): item is number => typeof item === "number");
  }
  return [];
}
