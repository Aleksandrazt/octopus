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
    tags: z.array(z.string()).default([]),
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
    tags: task.tags,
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

/** Фильтры доски задач, которые применяет Битрикс24 */
export interface BoardFilter {
  readonly role: TaskRole;
  /** Пустой список — задачи в любом статусе */
  readonly statuses: ReadonlyArray<number>;
  /** Только задачи со сроком */
  readonly withDeadline?: boolean;
}

/** Поля проекта-репозитория в форме */
export interface ProjectDraft {
  readonly name: string;
  readonly localPath: string;
  readonly repository: string | null;
  readonly defaultBranch: string;
  readonly description: string | null;
}

/** Проектов у одного человека немного: читаем список одной страницей с запасом */
const PROJECTS_LIMIT = 100;

/** Своя очередь задачи, совпадает с TaskQueue в services/development */
export const TASK_QUEUES = ["now", "next", "paused"] as const;
export type TaskQueue = (typeof TASK_QUEUES)[number];

function isTaskQueue(value: string): value is TaskQueue {
  return (TASK_QUEUES as ReadonlyArray<string>).includes(value);
}

/** Незнакомая очередь из более нового бэкенда пропускается, остальные отметки остаются */
const taskMarksSchema = z
  .object({ items: z.array(z.object({ task_id: z.number().int(), queue: z.string() })) })
  .transform(
    ({ items }) =>
      new Map(
        items.flatMap(({ task_id, queue }) =>
          isTaskQueue(queue) ? [[task_id, queue] as const] : [],
        ),
      ),
  );

/** Очередь задачи по её номеру; задачи без отметки в словаре нет */
export type TaskMarks = ReadonlyMap<number, TaskQueue>;

/** Клиент маршрутов Битрикс24, и проектов в Gateway */
export class DevelopmentApi {
  constructor(private readonly client: HttpClient) {}

  board(filter: BoardFilter, signal?: AbortSignal): Promise<TaskBoard> {
    const query = {
      role: filter.role,
      status: [...filter.statuses],
      sort_by: "priority",
      direction: "desc",
      ...(filter.withDeadline ? { has_deadline: "true" } : {}),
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

  taskMarks(signal?: AbortSignal): Promise<TaskMarks> {
    return this.client.get("/task-marks", taskMarksSchema, { signal });
  }

  /** Ставит отметку или снимает её при null; отметки хранятся только в Conductor */
  setTaskMark(taskId: number, queue: TaskQueue | null): Promise<void> {
    const path = `/task-marks/${taskId}`;
    return queue === null
      ? this.client.delete(path, operationStatusSchema)
      : this.client.put(path, operationStatusSchema, { body: { queue } });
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
