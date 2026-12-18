import { z } from "zod";

import {
  createdRecordSchema,
  cursorPageSchema,
  deletedRecordsSchema,
  operationStatusSchema,
} from "@/api/common";
import { gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";

/** Совпадают с NoteKind, GoalStatus и Horizon в services/notes/enums.py */
export const NOTE_KINDS = ["note", "idea", "goal"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

export const GOAL_STATUSES = ["active", "paused", "done"] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

export const HORIZONS = ["month", "quarter", "year", "someday"] as const;
export type Horizon = (typeof HORIZONS)[number];

const stepSchema = z
  .object({
    id_: z.uuid(),
    text: z.string(),
    done: z.boolean(),
    day_plan: z.boolean(),
    position: z.number().int(),
  })
  .transform(({ id_, day_plan, ...rest }) => ({ ...rest, id: id_, dayPlan: day_plan }));

export type Step = z.output<typeof stepSchema>;

const noteSchema = z
  .object({
    id_: z.uuid(),
    kind: z.enum(NOTE_KINDS),
    title: z.string().nullable(),
    body: z.string(),
    folder_id: z.uuid().nullable(),
    tags: z.array(z.string()),
    pinned: z.boolean(),
    archived: z.boolean(),
    day_plan: z.boolean(),
    goal_status: z.enum(GOAL_STATUSES).nullable(),
    horizon: z.enum(HORIZONS).nullable(),
    target_date: z.iso.date().nullable(),
    publication_id: z.uuid().nullable(),
    steps: z.array(stepSchema),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .transform(
    ({
      id_,
      folder_id,
      day_plan,
      goal_status,
      target_date,
      publication_id,
      created_at,
      updated_at,
      ...rest
    }) => ({
      ...rest,
      id: id_,
      folderId: folder_id,
      dayPlan: day_plan,
      goalStatus: goal_status,
      targetDate: target_date,
      publicationId: publication_id,
      createdAt: new Date(created_at),
      updatedAt: new Date(updated_at),
    }),
  );

export type Note = z.output<typeof noteSchema>;

const notePageSchema = cursorPageSchema(noteSchema);

const tagsSchema = z.array(z.object({ name: z.string(), count: z.number().int() }));
export type TagUsage = z.output<typeof tagsSchema>[number];

const foldersSchema = z.array(
  z
    .object({ id_: z.uuid(), name: z.string(), count: z.number().int() })
    .transform(({ id_, ...rest }) => ({ ...rest, id: id_ })),
);
export type FolderUsage = z.output<typeof foldersSchema>[number];

const inboxSchema = z.object({ count: z.number().int() }).transform(({ count }) => count);

const featuresSchema = z.object({ publications: z.boolean() });
export type NotesFeatures = z.output<typeof featuresSchema>;

/** Где лежит запись: все папки, «Входящие» без папки или конкретная папка */
export type NotePlace = "all" | "inbox" | { readonly folderId: string };

export interface NoteFilter {
  readonly place: NotePlace;
  readonly kinds?: ReadonlyArray<NoteKind>;
  readonly tag?: string;
  readonly dayPlan?: boolean;
  readonly archived?: boolean;
  readonly search?: string;
}

/** Поля записи, которые задаёт пользователь; null очищает поле */
export interface NoteChanges {
  readonly kind?: NoteKind;
  readonly title?: string | null;
  readonly body?: string;
  readonly folderId?: string | null;
  readonly tags?: ReadonlyArray<string>;
  readonly pinned?: boolean;
  readonly archived?: boolean;
  readonly dayPlan?: boolean;
  readonly goalStatus?: GoalStatus | null;
  readonly horizon?: Horizon | null;
  readonly targetDate?: string | null;
}

export interface StepChanges {
  readonly text?: string;
  readonly done?: boolean;
  readonly dayPlan?: boolean;
}

const PAGE_SIZE = 50;
const BASE_PATH = "/notes";

/** Имена полей в API: остальные совпадают */
const FIELD_NAMES: Partial<Record<keyof NoteChanges | keyof StepChanges, string>> = {
  folderId: "folder_id",
  dayPlan: "day_plan",
  goalStatus: "goal_status",
  targetDate: "target_date",
};

/** Тело CreateNote, UpdateNote и UpdateStep: пропущенные поля не отправляются */
export function toPayload(changes: NoteChanges | StepChanges): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(changes)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [FIELD_NAMES[key as keyof NoteChanges] ?? key, value]),
  );
}

/** Параметры фильтра в формате NoteFilter; виды уходят повторяющимся параметром */
export function filterParams(filter: NoteFilter): URLSearchParams {
  const params = new URLSearchParams();
  if (filter.place === "inbox") {
    params.set("inbox", "true");
  } else if (filter.place !== "all") {
    params.set("folder_id", filter.place.folderId);
  }
  filter.kinds?.forEach((kind) => params.append("kind", kind));
  if (filter.tag) {
    params.set("tag", filter.tag);
  }
  if (filter.dayPlan) {
    params.set("day_plan", "true");
  }
  if (filter.archived) {
    params.set("archived", "true");
  }
  if (filter.search) {
    params.set("search", filter.search);
  }
  return params;
}

/** Клиент маршрутов /notes в Gateway */
export class NotesApi {
  constructor(private readonly client: HttpClient) {}

  list(filter: NoteFilter, cursor?: string, signal?: AbortSignal) {
    const params = filterParams(filter);
    params.set("sort_by", "updated_at");
    params.set("direction", "desc");
    params.set("limit", String(PAGE_SIZE));
    if (cursor) {
      params.set("cursor", cursor);
    }
    return this.client.get(`${BASE_PATH}/items?${params.toString()}`, notePageSchema, { signal });
  }

  read(id: string, signal?: AbortSignal): Promise<Note> {
    return this.client.get(`${BASE_PATH}/items/${id}`, noteSchema, { signal });
  }

  create(changes: NoteChanges): Promise<string> {
    return this.client.post(`${BASE_PATH}/items`, createdRecordSchema, {
      body: toPayload(changes),
    });
  }

  update(id: string, changes: NoteChanges): Promise<void> {
    return this.client.patch(`${BASE_PATH}/items/${id}`, operationStatusSchema, {
      body: toPayload(changes),
    });
  }

  remove(ids: ReadonlyArray<string>): Promise<number> {
    return this.client.post(`${BASE_PATH}/items/bulk-delete`, deletedRecordsSchema, { body: ids });
  }

  draftPost(id: string): Promise<string> {
    return this.client.post(`${BASE_PATH}/items/${id}/publication-draft`, createdRecordSchema);
  }

  addStep(noteId: string, text: string): Promise<string> {
    return this.client.post(`${BASE_PATH}/items/${noteId}/steps`, createdRecordSchema, {
      body: { text },
    });
  }

  updateStep(id: string, changes: StepChanges): Promise<void> {
    return this.client.patch(`${BASE_PATH}/steps/${id}`, operationStatusSchema, {
      body: toPayload(changes),
    });
  }

  removeStep(id: string): Promise<void> {
    return this.client.delete(`${BASE_PATH}/steps/${id}`, operationStatusSchema);
  }

  tags(signal?: AbortSignal): Promise<TagUsage[]> {
    return this.client.get(`${BASE_PATH}/tags`, tagsSchema, { signal });
  }

  folders(signal?: AbortSignal): Promise<FolderUsage[]> {
    return this.client.get(`${BASE_PATH}/folders`, foldersSchema, { signal });
  }

  createFolder(name: string): Promise<string> {
    return this.client.post(`${BASE_PATH}/folders`, createdRecordSchema, { body: { name } });
  }

  renameFolder(id: string, name: string): Promise<void> {
    return this.client.patch(`${BASE_PATH}/folders/${id}`, operationStatusSchema, {
      body: { name },
    });
  }

  removeFolder(id: string): Promise<void> {
    return this.client.delete(`${BASE_PATH}/folders/${id}`, operationStatusSchema);
  }

  /** Сколько записей без архива лежит во «Входящих», то есть без папки */
  inboxCount(signal?: AbortSignal): Promise<number> {
    return this.client.get(`${BASE_PATH}/inbox`, inboxSchema, { signal });
  }

  features(signal?: AbortSignal): Promise<NotesFeatures> {
    return this.client.get(`${BASE_PATH}/features`, featuresSchema, { signal });
  }
}

export const notesApi = new NotesApi(gateway);
