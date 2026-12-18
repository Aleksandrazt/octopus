import { z } from "zod";

import { createdRecordSchema, operationStatusSchema } from "@/api/common";
import { CrudClient } from "@/api/crud";
import { gateway } from "@/api/gateway";
import type { HttpClient, Query } from "@/api/http";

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
type NotesFeatures = z.output<typeof featuresSchema>;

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
const FIELD_NAMES: Readonly<Record<string, string>> = {
  folderId: "folder_id",
  dayPlan: "day_plan",
  goalStatus: "goal_status",
  targetDate: "target_date",
};

/** Тело CreateNote, UpdateNote и UpdateStep: пропущенные поля не отправляются */
function toPayload(changes: NoteChanges | StepChanges): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(changes)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [FIELD_NAMES[key] ?? key, value]),
  );
}

/** Место записи в параметрах NoteFilter: «Входящие», папка или ничего для всех записей */
function placeQuery(place: NotePlace): Query {
  if (place === "all") {
    return {};
  }
  return place === "inbox" ? { inbox: true } : { folder_id: place.folderId };
}

/** Параметры фильтра в формате NoteFilter; виды уходят повторяющимся параметром */
function filterQuery(filter: NoteFilter): Query {
  return {
    ...placeQuery(filter.place),
    kind: filter.kinds,
    tag: filter.tag || undefined,
    day_plan: filter.dayPlan || undefined,
    archived: filter.archived || undefined,
    search: filter.search || undefined,
  };
}

/** Клиент маршрутов /notes в Gateway */
class NotesApi extends CrudClient<Note, NoteChanges, NoteChanges> {
  constructor(client: HttpClient) {
    super(client, `${BASE_PATH}/items`, noteSchema);
  }

  list(filter: NoteFilter, cursor?: string, signal?: AbortSignal) {
    return this.page(
      {
        ...filterQuery(filter),
        sort_by: "updated_at",
        direction: "desc",
        limit: PAGE_SIZE,
        cursor,
      },
      signal,
    );
  }

  protected override toPayload(fields: NoteChanges): Record<string, unknown> {
    return toPayload(fields);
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
