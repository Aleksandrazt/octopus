import { z } from "zod";

import {
  createdRecordSchema,
  cursorPageSchema,
  deletedRecordsSchema,
  operationStatusSchema,
} from "@/api/common";
import { gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";

/** Роль владельца вебхука в задаче, совпадает с TaskRole в services/development */
export const TASK_ROLES = ["responsible", "accomplice", "auditor", "creator"] as const;
export type TaskRole = (typeof TASK_ROLES)[number];

const dateTime = z.iso.datetime({ offset: true });
const optionalDate = dateTime
  .nullable()
  .optional()
  .transform((value) => (value ? new Date(value) : null));

const refSchema = z.object({ id: z.number().int(), name: z.string() });

export type BitrixRef = z.output<typeof refSchema>;

const taskSchema = z
  .object({
    id: z.number().int(),
    title: z.string(),
    description: z.string().nullable().optional(),
    status: z.number().int().nullable().optional(),
    priority: z.number().int().nullable().optional(),
    deadline: optionalDate,
    created_at: optionalDate,
    changed_at: optionalDate,
    group_id: z.number().int().nullable().optional(),
    group: refSchema.nullable().optional(),
    creator: refSchema.nullable().optional(),
    responsible: refSchema.nullable().optional(),
  })
  .transform((task) => ({
    id: task.id,
    title: task.title,
    description: task.description ?? "",
    status: task.status ?? null,
    priority: task.priority ?? null,
    deadline: task.deadline,
    createdAt: task.created_at,
    changedAt: task.changed_at,
    groupId: task.group?.id ?? task.group_id ?? null,
    groupName: task.group?.name ?? null,
    creator: task.creator ?? null,
    responsible: task.responsible ?? null,
  }));

export type BitrixTask = z.output<typeof taskSchema>;

const boardSchema = z.object({
  items: z.array(taskSchema),
  groups: z.array(
    z.object({ id: z.number().int().nullable(), name: z.string(), count: z.number() }),
  ),
  truncated: z.boolean(),
});

export type TaskBoard = z.output<typeof boardSchema>;
export type BoardGroup = TaskBoard["groups"][number];

const commentSchema = z
  .object({
    id: z.number().int(),
    author_id: z.number().int().nullable(),
    author_name: z.string(),
    created_at: dateTime.nullable(),
    text: z.string(),
  })
  .transform((comment) => ({
    id: comment.id,
    authorId: comment.author_id,
    authorName: comment.author_name,
    createdAt: comment.created_at ? new Date(comment.created_at) : null,
    text: comment.text,
  }));

export type TaskComment = z.output<typeof commentSchema>;

const commentsSchema = z.object({ items: z.array(commentSchema) }).transform(({ items }) => items);
const groupsSchema = z.object({ items: z.array(refSchema) }).transform(({ items }) => items);

const projectSchema = z
  .object({
    id_: z.uuid(),
    name: z.string(),
    local_path: z.string(),
    description: z.string().nullable(),
    repository: z.string().nullable(),
    default_branch: z.string(),
    bitrix_groups: z.array(refSchema).default([]),
    created_at: dateTime,
    updated_at: dateTime,
  })
  .transform((project) => ({
    id: project.id_,
    name: project.name,
    localPath: project.local_path,
    description: project.description,
    repository: project.repository,
    defaultBranch: project.default_branch,
    bitrixGroups: project.bitrix_groups,
    createdAt: new Date(project.created_at),
    updatedAt: new Date(project.updated_at),
  }));

export type Project = z.output<typeof projectSchema>;

const projectPageSchema = cursorPageSchema(projectSchema);
const runAcceptedSchema = z.object({ run_id: z.uuid() }).transform(({ run_id }) => run_id);

/** Фильтры доски задач, которые применяет Битрикс24 */
export interface BoardFilter {
  readonly role: TaskRole;
  /** Пустой список — задачи в любом статусе */
  readonly statuses: ReadonlyArray<number>;
}

/** Поля проекта-репозитория в форме */
export interface ProjectDraft {
  readonly name: string;
  readonly localPath: string;
  readonly repository: string | null;
  readonly defaultBranch: string;
  readonly description: string | null;
}

/** Что пользователь передаёт исполнителю при запуске работы по задаче */
export interface RunRequest {
  readonly projectId: string;
  readonly taskId: number;
  readonly instructions: string;
  readonly includeDescription: boolean;
  readonly commentIds: ReadonlyArray<number>;
}

/** Проектов у одного человека немного: читаем список одной страницей с запасом */
const PROJECTS_LIMIT = 100;

/** Клиент маршрутов Битрикс24, проектов и запуска разработки в Gateway */
export class DevelopmentApi {
  constructor(private readonly client: HttpClient) {}

  board(filter: BoardFilter, signal?: AbortSignal): Promise<TaskBoard> {
    const query = {
      role: filter.role,
      status: [...filter.statuses],
      sort_by: "priority",
      direction: "desc",
    };
    return this.client.get("/bitrix/tasks/board", boardSchema, { query, signal });
  }

  task(id: number, signal?: AbortSignal): Promise<BitrixTask> {
    return this.client.get(`/bitrix/tasks/${id}`, taskSchema, { signal });
  }

  comments(id: number, signal?: AbortSignal): Promise<ReadonlyArray<TaskComment>> {
    return this.client.get(`/bitrix/tasks/${id}/comments`, commentsSchema, { signal });
  }

  bitrixGroups(signal?: AbortSignal): Promise<ReadonlyArray<BitrixRef>> {
    return this.client.get("/bitrix/groups", groupsSchema, { signal });
  }

  async projects(signal?: AbortSignal): Promise<ReadonlyArray<Project>> {
    const query = { limit: PROJECTS_LIMIT, sort_by: "name" };
    const page = await this.client.get("/projects", projectPageSchema, { query, signal });
    return page.items;
  }

  createProject(draft: ProjectDraft): Promise<string> {
    return this.client.post("/projects", createdRecordSchema, { body: toProjectPayload(draft) });
  }

  updateProject(id: string, draft: ProjectDraft): Promise<void> {
    const body = toProjectPayload(draft);
    return this.client.patch(`/projects/${id}`, operationStatusSchema, { body });
  }

  deleteProject(id: string): Promise<number> {
    return this.client.post("/projects/bulk-delete", deletedRecordsSchema, { body: [id] });
  }

  setBitrixGroups(id: string, groups: ReadonlyArray<BitrixRef>): Promise<void> {
    const body = { groups };
    return this.client.put(`/projects/${id}/bitrix-groups`, operationStatusSchema, { body });
  }

  /** UUID запуска создаётся на клиенте: повтор запроса не заведёт второй запуск */
  startRun(runId: string, request: RunRequest): Promise<string> {
    const body = {
      project_id: request.projectId,
      bitrix_task_id: request.taskId,
      instructions: request.instructions,
      include_description: request.includeDescription,
      comment_ids: request.commentIds,
      confirmed: true,
    };
    return this.client.put(`/development/runs/${runId}`, runAcceptedSchema, { body });
  }
}

/** Тело CreateProject и UpdateProject в формате Development */
export function toProjectPayload(draft: ProjectDraft) {
  return {
    name: draft.name,
    local_path: draft.localPath,
    repository: draft.repository,
    default_branch: draft.defaultBranch,
    description: draft.description,
  };
}

export const developmentApi = new DevelopmentApi(gateway);
