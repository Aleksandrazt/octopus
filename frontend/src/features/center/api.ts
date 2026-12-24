import type { ClipboardEvent } from "react";
import { z } from "zod";

import { createdRecordSchema, operationStatusSchema } from "@/api/common";
import { API_BASE_URL, gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";

/** Совпадает с TaskKind в services/roadmap/enums.py */
const TASK_KINDS = ["plan", "bug"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

const taskSchema = z.object({
  id_: z.uuid(),
  kind: z.enum(TASK_KINDS),
  area: z.string(),
  text: z.string(),
  done: z.boolean(),
  /** Скриншоты по порядку */
  images: z.array(z.uuid()).default([]),
});

const roadmapFields = z.object({
  modified_at: z.iso.datetime({ offset: true }).nullable(),
  areas: z.array(z.object({ area: z.string(), title: z.string() })),
  tasks: z.array(taskSchema),
});

const roadmapSchema = roadmapFields.transform(({ modified_at, ...rest }) => ({
  ...rest,
  modifiedAt: modified_at ? new Date(modified_at) : null,
}));

const projectSchema = roadmapFields
  .extend({ id_: z.uuid(), name: z.string() })
  .transform(({ id_, modified_at, ...rest }) => ({
    ...rest,
    id: id_,
    modifiedAt: modified_at ? new Date(modified_at) : null,
  }));

const progressSchema = z.object({ done: z.number().int(), total: z.number().int() });

const projectsSchema = z
  .object({
    projects: z.array(
      z
        .object({ id_: z.uuid(), name: z.string(), plans: progressSchema, bugs: progressSchema })
        .transform(({ id_, ...rest }) => ({ ...rest, id: id_ })),
    ),
  })
  .transform(({ projects }) => projects);

const exportSchema = z.object({ markdown: z.string() }).transform(({ markdown }) => markdown);

export type Roadmap = z.output<typeof roadmapSchema>;
export type Task = z.output<typeof taskSchema>;
export type Project = z.output<typeof projectSchema>;
export type ProjectSummary = z.output<typeof projectsSchema>[number];
export type Progress = z.output<typeof progressSchema>;
export type Area = Roadmap["areas"][number];

export interface NewTask {
  readonly kind: TaskKind;
  readonly area: string;
  readonly text: string;
  /** Место в сервисе; без него запись встаёт последней */
  readonly position?: number;
}

export interface TaskChanges {
  readonly text?: string;
  readonly done?: boolean;
  readonly area?: string;
  /** Новое место среди записей того же вида и сервиса; 0 — самый верх */
  readonly position?: number;
}

/** Планы и баги командного центра через Gateway */
class RoadmapApi {
  constructor(private readonly client: HttpClient) {}

  read(signal?: AbortSignal): Promise<Roadmap> {
    return this.client.get("/roadmap", roadmapSchema, { signal });
  }

  exportMarkdown(): Promise<string> {
    return this.client.get("/roadmap/export", exportSchema);
  }

  /** Без проекта запись попадает в командный центр */
  create(task: NewTask, projectId: string | null): Promise<string> {
    const body = projectId ? { ...task, project_id: projectId } : task;
    return this.client.post("/roadmap/tasks", createdRecordSchema, { body });
  }

  update(id: string, changes: TaskChanges): Promise<void> {
    return this.client.patch(`/roadmap/tasks/${id}`, operationStatusSchema, { body: changes });
  }

  remove(id: string): Promise<void> {
    return this.client.delete(`/roadmap/tasks/${id}`, operationStatusSchema);
  }

  addImage(taskId: string, file: File): Promise<string> {
    const form = new FormData();
    form.append("file", file);
    return this.client.post(`/roadmap/tasks/${taskId}/images`, createdRecordSchema, {
      body: form,
    });
  }

  removeImage(imageId: string): Promise<void> {
    return this.client.delete(`/roadmap/images/${imageId}`, operationStatusSchema);
  }
}

/** Проекты и их части через Gateway */
class ProjectsApi {
  constructor(private readonly client: HttpClient) {}

  list(signal?: AbortSignal): Promise<ProjectSummary[]> {
    return this.client.get("/roadmap/projects", projectsSchema, { signal });
  }

  read(id: string, signal?: AbortSignal): Promise<Project> {
    return this.client.get(projectPath(id), projectSchema, { signal });
  }

  exportMarkdown(id: string): Promise<string> {
    return this.client.get(`${projectPath(id)}/export`, exportSchema);
  }

  create(name: string): Promise<string> {
    return this.client.post("/roadmap/projects", createdRecordSchema, { body: { name } });
  }

  rename(id: string, name: string): Promise<void> {
    return this.client.patch(projectPath(id), operationStatusSchema, { body: { name } });
  }

  remove(id: string): Promise<void> {
    return this.client.delete(projectPath(id), operationStatusSchema);
  }

  addArea(id: string, title: string): Promise<string> {
    return this.client.post(`${projectPath(id)}/areas`, createdRecordSchema, { body: { title } });
  }

  renameArea(id: string, area: string, title: string): Promise<void> {
    return this.client.patch(areaPath(id, area), operationStatusSchema, { body: { title } });
  }

  removeArea(id: string, area: string): Promise<void> {
    return this.client.delete(areaPath(id, area), operationStatusSchema);
  }
}

function projectPath(id: string): string {
  return `/roadmap/projects/${encodeURIComponent(id)}`;
}

function areaPath(id: string, area: string): string {
  return `${projectPath(id)}/areas/${encodeURIComponent(area)}`;
}

/** Адрес файла скриншота записи */
export function taskImageSrc(imageId: string): string {
  return `${API_BASE_URL}/roadmap/images/${imageId}/content`;
}

/** Картинки из вставки; текст вставляется как обычно, картинки уходят в onFiles */
export function pastedImages(
  event: ClipboardEvent<HTMLElement>,
  onFiles: (files: File[]) => void,
): void {
  const files = imageFiles(event.clipboardData.files);
  if (files.length === 0) return;
  event.preventDefault();
  onFiles(files);
}

/** Картинки из буфера обмена или перетаскивания; остальные файлы пропускаются */
export function imageFiles(files: FileList | null | undefined): File[] {
  return [...(files ?? [])].filter((file) => file.type.startsWith("image/"));
}

export const roadmapApi = new RoadmapApi(gateway);
export const projectsApi = new ProjectsApi(gateway);

/** Совпадают с LogLevel и LogKind в services/common/monitoring/schema.py */
export const LOG_LEVELS = ["info", "warning", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
export const LOG_KINDS = ["request", "event"] as const;
export type LogKind = (typeof LOG_KINDS)[number];

const snapshotSchema = z
  .object({
    service: z.string(),
    started_at: z.iso.datetime({ offset: true }),
    uptime_seconds: z.number(),
    memory_bytes: z.number().int().nullable(),
    peak_memory_bytes: z.number().int().nullable(),
    cpu_percent: z.number().nullable(),
    threads: z.number().int(),
    requests_total: z.number().int(),
    errors_total: z.number().int(),
    warnings_total: z.number().int(),
    requests_last_minute: z.number().int(),
    average_ms: z.number().nullable(),
    p95_ms: z.number().nullable(),
  })
  .transform((raw) => ({
    service: raw.service,
    startedAt: new Date(raw.started_at),
    uptimeSeconds: raw.uptime_seconds,
    memoryBytes: raw.memory_bytes,
    peakMemoryBytes: raw.peak_memory_bytes,
    cpuPercent: raw.cpu_percent,
    threads: raw.threads,
    requestsTotal: raw.requests_total,
    errorsTotal: raw.errors_total,
    warningsTotal: raw.warnings_total,
    requestsLastMinute: raw.requests_last_minute,
    averageMs: raw.average_ms,
    p95Ms: raw.p95_ms,
  }));

const serviceStateSchema = z.object({
  service: z.string(),
  snapshot: snapshotSchema.nullable(),
  error: z.string().nullable(),
});

const logEntrySchema = z
  .object({
    at: z.iso.datetime({ offset: true }),
    level: z.enum(LOG_LEVELS),
    kind: z.enum(LOG_KINDS),
    text: z.string(),
    method: z.string().nullable(),
    path: z.string().nullable(),
    status: z.number().int().nullable(),
    duration_ms: z.number().nullable(),
  })
  .transform(({ at, duration_ms, ...rest }) => ({
    ...rest,
    at: new Date(at),
    durationMs: duration_ms,
  }));

export type ServiceState = z.output<typeof serviceStateSchema>;
export type LogEntry = z.output<typeof logEntrySchema>;

export interface LogFilters {
  readonly kind?: LogKind;
  /** Важность не ниже заданной */
  readonly level?: LogLevel;
  readonly query?: string;
  readonly limit?: number;
}

/** Нагрузка и журналы сервисов через Gateway */
class MonitoringApi {
  constructor(private readonly client: HttpClient) {}

  services(signal?: AbortSignal): Promise<ServiceState[]> {
    return this.client.get("/monitoring/services", z.array(serviceStateSchema), { signal });
  }

  log(service: string, filters: LogFilters, signal?: AbortSignal): Promise<LogEntry[]> {
    return this.client.get(
      `/monitoring/services/${encodeURIComponent(service)}/log`,
      z.array(logEntrySchema),
      { query: { ...filters, query: filters.query?.trim() || undefined }, signal },
    );
  }
}

export const monitoringApi = new MonitoringApi(gateway);
