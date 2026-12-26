import { z } from "zod";

import { API_BASE_URL, gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";
import { uploadFile } from "@/api/upload";

const timestampSchema = z.iso.datetime({ offset: true });

const blockSchema = z.object({ name: z.string(), installed: z.boolean(), files: z.boolean() });

/** Блок данных сборки и установлен ли он на стенде */
export type DataBlock = z.output<typeof blockSchema>;

/** Совпадают с FileKind в services/exporter/library.py */
const FILE_KINDS = ["archive", "installer"] as const;

const storedFileSchema = z
  .object({
    name: z.string(),
    kind: z.enum(FILE_KINDS),
    size: z.number().int().nonnegative(),
    modified: timestampSchema,
  })
  .transform(({ modified, ...rest }) => ({ ...rest, modified: new Date(modified) }));

/** Архив данных или установщик в каталоге архивов */
export type StoredFile = z.output<typeof storedFileSchema>;

const sourceSchema = z.object({
  available: z.boolean(),
  commit: z.string().nullable().default(null),
  changes: z.array(z.string()).default([]),
  error: z.string().nullable().default(null),
});

/** Из какого коммита соберётся установщик и что в него не попадёт */
type InstallerSource = z.output<typeof sourceSchema>;

const manifestSchema = z.object({
  created_at: z.string(),
  postgres_version: z.string(),
  blocks: z.array(
    z.object({
      name: z.string(),
      revision: z.string().nullable(),
      tables: z.number().int(),
      rows: z.number().int(),
      files: z.number().int().nullable(),
    }),
  ),
});

/** Опись архива: какие блоки и сколько в них строк и файлов */
export type Manifest = z.output<typeof manifestSchema>;

/** Совпадают с ConflictPolicy в services/exporter/conflicts.py */
export const CONFLICT_POLICIES = ["newer", "archive", "keep"] as const;
export type ConflictPolicy = (typeof CONFLICT_POLICIES)[number];

/** Совпадают с BlockStatus в services/exporter/service.py */
const BLOCK_STATUSES = ["imported", "skipped", "failed"] as const;
export type BlockStatus = (typeof BLOCK_STATUSES)[number];

const reportSchema = z.object({
  dry_run: z.boolean(),
  manifest: manifestSchema,
  blocks: z.array(
    z.object({
      name: z.string(),
      status: z.enum(BLOCK_STATUSES),
      reasons: z.array(z.string()),
      warnings: z.array(z.string()),
      tables: z.array(
        z.object({
          name: z.string(),
          offered: z.number().int(),
          inserted: z.number().int(),
          skipped: z.number().int(),
          matched: z.number().int(),
          ambiguous: z.number().int(),
          updated: z.number().int(),
          kept: z.number().int(),
        }),
      ),
      files: z
        .object({
          copied: z.number().int(),
          identical: z.number().int(),
          conflicts: z.array(z.string()),
          replaced: z.number().int(),
        })
        .nullable(),
    }),
  ),
  restart: z.array(z.string()),
});

/** Итог импорта или подсчёта того, что импорт добавит */
export type ImportReport = z.output<typeof reportSchema>;
export type BlockReport = ImportReport["blocks"][number];

/** Совпадают с JobKind в services/exporter/jobs.py */
const JOB_KINDS = ["export", "inspect", "import", "installer"] as const;

/** Совпадают с TaskStatus в services/common/constant/enums.py */
const JOB_STATUSES = ["queued", "running", "succeeded", "failed"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

const jobSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(JOB_KINDS),
    title: z.string(),
    status: z.enum(JOB_STATUSES),
    created_at: timestampSchema,
    started_at: timestampSchema.nullable(),
    finished_at: timestampSchema.nullable(),
    error: z.string().nullable(),
    archive: z.string().nullable().default(null),
    manifest: manifestSchema.nullable().default(null),
    report: reportSchema.nullable().default(null),
    installer: z
      .object({
        name: z.string(),
        commit: z.string(),
        changes: z.array(z.string()),
        data: z.string().nullable(),
      })
      .nullable()
      .default(null),
  })
  .transform(({ created_at, finished_at, started_at: _started, ...rest }) => ({
    ...rest,
    createdAt: new Date(created_at),
    finishedAt: finished_at === null ? null : new Date(finished_at),
  }));

/** Фоновое задание экспортера и его итог */
export type Job = z.output<typeof jobSchema>;

/** Задание ещё выполняется: другое поставить нельзя */
export function isActive(job: Job): boolean {
  return job.status === "queued" || job.status === "running";
}

/** Запрос задания; пароль уходит только в нём и в ответах не возвращается */
export type JobRequest =
  | { kind: "export"; passphrase: string; blocks: string[] }
  | { kind: "inspect"; archive: string; passphrase: string }
  | {
      kind: "import";
      archive: string;
      passphrase: string;
      blocks: string[];
      dry_run: boolean;
      allow_partial: boolean;
      on_conflict: ConflictPolicy;
    }
  | { kind: "installer"; archive: string | null };

const BASE_PATH = "/exporter";

/** Адрес скачивания архива или установщика */
export function fileUrl(name: string): string {
  return `${API_BASE_URL}${BASE_PATH}/files/${encodeURIComponent(name)}`;
}

/** Клиент маршрутов /exporter в Gateway */
class ExporterApi {
  constructor(private readonly client: HttpClient) {}

  blocks(signal?: AbortSignal): Promise<DataBlock[]> {
    return this.client.get(`${BASE_PATH}/blocks`, z.array(blockSchema), { signal });
  }

  files(signal?: AbortSignal): Promise<StoredFile[]> {
    return this.client.get(`${BASE_PATH}/files`, z.array(storedFileSchema), { signal });
  }

  /** Загрузить архив с другого стенда потоком, сообщая долю отправленного */
  async upload(file: File, onProgress?: (fraction: number) => void): Promise<StoredFile> {
    const url = this.client.url(`${BASE_PATH}/files`, { name: file.name });
    return storedFileSchema.parse(await uploadFile(url, file, onProgress));
  }

  deleteFile(name: string): Promise<unknown> {
    return this.client.delete(`${BASE_PATH}/files/${encodeURIComponent(name)}`, z.unknown());
  }

  installerSource(signal?: AbortSignal): Promise<InstallerSource> {
    return this.client.get(`${BASE_PATH}/installer`, sourceSchema, { signal });
  }

  /** Последние задания, сначала новые */
  jobs(signal?: AbortSignal): Promise<Job[]> {
    return this.client.get(`${BASE_PATH}/jobs`, z.array(jobSchema), { signal });
  }

  job(id: string, signal?: AbortSignal): Promise<Job> {
    return this.client.get(`${BASE_PATH}/jobs/${id}`, jobSchema, { signal });
  }

  createJob(request: JobRequest): Promise<Job> {
    return this.client.post(`${BASE_PATH}/jobs`, jobSchema, { body: request });
  }
}

export const exporterApi = new ExporterApi(gateway);
