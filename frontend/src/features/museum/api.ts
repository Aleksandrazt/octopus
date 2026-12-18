import { z } from "zod";

import {
  createdRecordSchema,
  cursorPageSchema,
  deletedRecordsSchema,
  operationStatusSchema,
} from "@/api/common";
import { API_BASE_URL, gateway } from "@/api/gateway";
import type { HttpClient, Query } from "@/api/http";

/** Совпадает с WorkKind в services/museum/enums.py */
export const WORK_KINDS = ["painting", "photo", "drawing", "sculpture", "other"] as const;
export type WorkKind = (typeof WORK_KINDS)[number];

const imageSchema = z
  .object({
    id_: z.uuid(),
    content_type: z.string(),
    size: z.number().int(),
    position: z.number().int(),
    caption: z.string().nullable(),
  })
  .transform(({ id_, content_type, ...rest }) => ({
    ...rest,
    id: id_,
    contentType: content_type,
  }));

export type WorkImage = z.output<typeof imageSchema>;

const workSchema = z
  .object({
    id_: z.uuid(),
    title: z.string(),
    author: z.string().nullable(),
    kind: z.enum(WORK_KINDS),
    era: z.string().nullable(),
    century: z.number().int().nullable(),
    seen_at: z.string().nullable(),
    seen_on: z.iso.date().nullable(),
    notes: z.string(),
    tags: z.array(z.string()),
    images: z.array(imageSchema),
    hall_ids: z.array(z.uuid()),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .transform(({ id_, seen_at, seen_on, hall_ids, created_at, updated_at, ...rest }) => ({
    ...rest,
    id: id_,
    seenAt: seen_at,
    seenOn: seen_on,
    hallIds: hall_ids,
    createdAt: new Date(created_at),
    updatedAt: new Date(updated_at),
  }));

export type Work = z.output<typeof workSchema>;

const workPageSchema = cursorPageSchema(workSchema);

const pickedSchema = z.object({ work: workSchema.nullable() }).transform(({ work }) => work);

function groupSchema<T extends z.ZodType>(key: T) {
  return z
    .object({ key, count: z.number().int(), cover_image_id: z.uuid().nullable() })
    .transform(({ cover_image_id, ...rest }) => ({ ...rest, coverImageId: cover_image_id }));
}

const overviewSchema = z.object({
  total: z.number().int(),
  authors: z.array(groupSchema(z.string())),
  kinds: z.array(groupSchema(z.enum(WORK_KINDS))),
  tags: z.array(groupSchema(z.string())),
  centuries: z.array(groupSchema(z.number().int())),
  places: z.array(groupSchema(z.string())),
});

export type Overview = z.output<typeof overviewSchema>;
export type Group<K> = {
  readonly key: K;
  readonly count: number;
  readonly coverImageId: string | null;
};

const hallSummaryShape = {
  id_: z.uuid(),
  title: z.string(),
  description: z.string(),
  cover_work_id: z.uuid().nullable(),
  cover_image_id: z.uuid().nullable(),
  position: z.number().int(),
  works: z.number().int(),
  created_at: z.iso.datetime({ offset: true }),
};

function hallFields<
  T extends {
    id_: string;
    cover_work_id: string | null;
    cover_image_id: string | null;
    created_at: string;
  },
>(hall: T) {
  const { id_, cover_work_id, cover_image_id, created_at, ...rest } = hall;
  return {
    ...rest,
    id: id_,
    coverWorkId: cover_work_id,
    coverImageId: cover_image_id,
    createdAt: new Date(created_at),
  };
}

const hallSummarySchema = z.object(hallSummaryShape).transform(hallFields);
export type HallSummary = z.output<typeof hallSummarySchema>;

const exhibitSchema = z.object({
  position: z.number().int(),
  caption: z.string().nullable(),
  work: workSchema,
});

export type Exhibit = z.output<typeof exhibitSchema>;

const hallSchema = z
  .object({ ...hallSummaryShape, exhibits: z.array(exhibitSchema) })
  .transform(hallFields);

export type Hall = z.output<typeof hallSchema>;

/** Отбор работ: всё необязательно, пустое не отправляется */
export interface WorkFilter {
  readonly kind?: WorkKind;
  readonly author?: string;
  readonly tag?: string;
  readonly century?: number;
  readonly seenAt?: string;
  readonly hallId?: string;
  readonly search?: string;
}

/** Поля работы, которые задаёт пользователь; null очищает поле */
export interface WorkDraft {
  readonly title?: string;
  readonly author?: string | null;
  readonly kind?: WorkKind;
  readonly era?: string | null;
  readonly seenAt?: string | null;
  readonly seenOn?: string | null;
  readonly notes?: string;
  readonly tags?: ReadonlyArray<string>;
}

export interface HallDraft {
  readonly title?: string;
  readonly description?: string;
  readonly coverWorkId?: string | null;
  readonly position?: number;
}

export interface ExhibitChanges {
  readonly position?: number;
  readonly caption?: string | null;
}

const PAGE_SIZE = 60;
const BASE_PATH = "/museum";

/** Имена полей в API: остальные совпадают */
const FIELD_NAMES: Readonly<Record<string, string>> = {
  seenAt: "seen_at",
  seenOn: "seen_on",
  hallId: "hall_id",
  coverWorkId: "cover_work_id",
};

/** Тело запроса в именах API: пропущенные поля не отправляются */
export function toPayload(changes: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(changes)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [FIELD_NAMES[key] ?? key, value]),
  );
}

/** Параметры отбора: пустые значения не отправляются */
export function filterQuery(filter: WorkFilter): Query {
  return toPayload(
    Object.fromEntries(Object.entries(filter).filter(([, value]) => value !== "")),
  ) as Query;
}

/** Адрес файла изображения для <img> */
export function imageSrc(imageId: string): string {
  return `${API_BASE_URL}${BASE_PATH}/images/${imageId}/content`;
}

/** Клиент маршрутов /museum в Gateway */
export class MuseumApi {
  constructor(private readonly client: HttpClient) {}

  works(filter: WorkFilter, cursor?: string, signal?: AbortSignal) {
    return this.client.get(`${BASE_PATH}/works`, workPageSchema, {
      query: {
        ...filterQuery(filter),
        sort_by: "created_at",
        direction: "desc",
        limit: PAGE_SIZE,
        cursor,
      },
      signal,
    });
  }

  work(id: string, signal?: AbortSignal): Promise<Work> {
    return this.client.get(`${BASE_PATH}/works/${id}`, workSchema, { signal });
  }

  create(draft: WorkDraft): Promise<string> {
    return this.client.post(`${BASE_PATH}/works`, createdRecordSchema, { body: toPayload(draft) });
  }

  update(id: string, draft: WorkDraft): Promise<void> {
    return this.client.patch(`${BASE_PATH}/works/${id}`, operationStatusSchema, {
      body: toPayload(draft),
    });
  }

  remove(ids: ReadonlyArray<string>): Promise<number> {
    return this.client.post(`${BASE_PATH}/works/bulk-delete`, deletedRecordsSchema, { body: ids });
  }

  addImage(workId: string, file: File, caption?: string): Promise<string> {
    const form = new FormData();
    form.append("file", file);
    if (caption) {
      form.append("caption", caption);
    }
    return this.client.post(`${BASE_PATH}/works/${workId}/images`, createdRecordSchema, {
      body: form,
    });
  }

  updateImage(id: string, changes: { position?: number; caption?: string | null }) {
    return this.client.patch(`${BASE_PATH}/images/${id}`, operationStatusSchema, {
      body: changes,
    });
  }

  removeImage(id: string): Promise<void> {
    return this.client.delete(`${BASE_PATH}/images/${id}`, operationStatusSchema);
  }

  overview(signal?: AbortSignal): Promise<Overview> {
    return this.client.get(`${BASE_PATH}/overview`, overviewSchema, { signal });
  }

  /** Работа дня по календарю пользователя: весь день одна и та же */
  daily(day: string, signal?: AbortSignal): Promise<Work | null> {
    return this.client.get(`${BASE_PATH}/works/daily`, pickedSchema, { query: { day }, signal });
  }

  /** Случайная работа с изображением, по возможности не exclude */
  random(exclude?: string, signal?: AbortSignal): Promise<Work | null> {
    return this.client.get(`${BASE_PATH}/works/random`, pickedSchema, {
      query: { exclude },
      signal,
    });
  }

  halls(signal?: AbortSignal): Promise<HallSummary[]> {
    return this.client.get(`${BASE_PATH}/halls`, z.array(hallSummarySchema), { signal });
  }

  hall(id: string, signal?: AbortSignal): Promise<Hall> {
    return this.client.get(`${BASE_PATH}/halls/${id}`, hallSchema, { signal });
  }

  createHall(draft: HallDraft): Promise<string> {
    return this.client.post(`${BASE_PATH}/halls`, createdRecordSchema, { body: toPayload(draft) });
  }

  updateHall(id: string, draft: HallDraft): Promise<void> {
    return this.client.patch(`${BASE_PATH}/halls/${id}`, operationStatusSchema, {
      body: toPayload(draft),
    });
  }

  removeHall(id: string): Promise<void> {
    return this.client.delete(`${BASE_PATH}/halls/${id}`, operationStatusSchema);
  }

  hang(hallId: string, workId: string): Promise<void> {
    return this.client.post(`${BASE_PATH}/halls/${hallId}/works`, operationStatusSchema, {
      body: { work_id: workId },
    });
  }

  updateExhibit(hallId: string, workId: string, changes: ExhibitChanges): Promise<void> {
    return this.client.patch(
      `${BASE_PATH}/halls/${hallId}/works/${workId}`,
      operationStatusSchema,
      { body: changes },
    );
  }

  unhang(hallId: string, workId: string): Promise<void> {
    return this.client.delete(
      `${BASE_PATH}/halls/${hallId}/works/${workId}`,
      operationStatusSchema,
    );
  }
}

export const museumApi = new MuseumApi(gateway);
