import { z } from "zod";

import { createdRecordSchema, deletedRecordsSchema, operationStatusSchema } from "@/api/common";
import { gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";

import { type WorkerTasks, workerTasks } from "./workerTasks";

const envSetSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    project_id: z.uuid(),
    target: z.string(),
    keys: z.array(z.string()),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .transform((set) => ({
    id: set.id,
    name: set.name,
    projectId: set.project_id,
    target: set.target,
    keys: set.keys,
    createdAt: new Date(set.created_at),
    updatedAt: new Date(set.updated_at),
  }));

/** Набор переменных окружения проекта без значений */
export type EnvSet = z.output<typeof envSetSchema>;

const envSetListSchema = z.object({ items: z.array(envSetSchema) }).transform(({ items }) => items);
const revealedSchema = z.object({ content: z.string() }).transform(({ content }) => content);

const captureSchema = z.object({
  env_set_id: z.uuid(),
  name: z.string(),
  target: z.string(),
  keys: z.array(z.string()),
});
const applySchema = z
  .object({
    target: z.string(),
    keys: z.array(z.string()),
    written: z.boolean(),
    previous_keys: z.array(z.string()).default([]),
  })
  .transform((result) => ({ ...result, previousKeys: result.previous_keys }));

export type ApplyResult = z.output<typeof applySchema>;

const missingSchema = z.object({ key: z.string() }).passthrough();
const comparisonSchema = z
  .object({
    ok: z.boolean(),
    truncated: z.boolean().optional(),
    files: z
      .array(
        z
          .object({
            template: z.string(),
            env_file: z.string(),
            env_exists: z.boolean(),
            ok: z.boolean(),
            missing: z.array(missingSchema).default([]),
            empty: z.array(z.string()).default([]),
            extra: z.array(z.string()).default([]),
            error: z.string().nullable().optional(),
          })
          .transform((file) => ({
            template: file.template,
            envFile: file.env_file,
            envExists: file.env_exists,
            ok: file.ok,
            missing: file.missing.map((item) => item.key),
            empty: file.empty,
            extra: file.extra,
            error: file.error ?? null,
          })),
      )
      .default([]),
  })
  .passthrough();

/** Сверка .env проекта с шаблонами из Git */
export type EnvComparison = z.output<typeof comparisonSchema>;

/** Поля набора в форме */
export interface EnvSetDraft {
  readonly name: string;
  readonly target: string;
  readonly content: string;
}

const BASE_PATH = "/credentials/env-sets";

/** Наборы env в Credentials и операции Worker с файлом .env проекта */
export class EnvApi {
  constructor(
    private readonly client: HttpClient,
    private readonly tasks: WorkerTasks,
  ) {}

  list(projectId: string, signal?: AbortSignal): Promise<ReadonlyArray<EnvSet>> {
    const query = { project_id: projectId };
    return this.client.get(BASE_PATH, envSetListSchema, { query, signal });
  }

  create(projectId: string, draft: EnvSetDraft): Promise<string> {
    const body = { project_id: projectId, ...draft };
    return this.client.post(BASE_PATH, createdRecordSchema, { body });
  }

  update(id: string, changes: Partial<EnvSetDraft>): Promise<void> {
    return this.client.patch(`${BASE_PATH}/${id}`, operationStatusSchema, { body: changes });
  }

  reveal(id: string): Promise<string> {
    return this.client.post(`${BASE_PATH}/${id}/reveal`, revealedSchema);
  }

  remove(id: string): Promise<number> {
    return this.client.post(`${BASE_PATH}/bulk-delete`, deletedRecordsSchema, { body: [id] });
  }

  /** Worker сам читает файл и сохраняет его в Credentials: значения не идут через очередь */
  capture(projectId: string, name: string, target: string) {
    const input = { project_id: projectId, name, target, confirmed: true };
    return this.tasks.run("project_env_capture", input, captureSchema);
  }

  /** Worker сам забирает набор из Credentials и записывает файл в репозиторий */
  apply(projectId: string, envSetId: string, target: string): Promise<ApplyResult> {
    const input = { project_id: projectId, env_set_id: envSetId, target, confirmed: true };
    return this.tasks.run("project_env_apply", input, applySchema);
  }

  compare(projectId: string): Promise<EnvComparison> {
    return this.tasks.run("project_env", { project_id: projectId }, comparisonSchema);
  }
}

export const envApi = new EnvApi(gateway, workerTasks);
