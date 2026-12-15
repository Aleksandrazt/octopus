import { z } from "zod";

import {
  createdRecordSchema,
  cursorPageSchema,
  deletedRecordsSchema,
  operationStatusSchema,
} from "@/api/common";
import { API_BASE_URL, gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";

/** Дата без времени в формате YYYY-MM-DD, как entry_date в services/diary */
const isoDateSchema = z.iso.date();

const photoSchema = z
  .object({
    id_: z.uuid(),
    content_type: z.string(),
    size: z.number().int(),
    caption: z.string().nullable(),
    position: z.number().int(),
    tags: z.array(z.string()),
    created_at: z.iso.datetime({ offset: true }),
    content_url: z.string(),
    kind: z.enum(["photo", "video"]),
  })
  .transform(({ id_, content_type, content_url, created_at, ...rest }) => ({
    ...rest,
    id: id_,
    contentType: content_type,
    src: photoSrc(content_url),
    createdAt: new Date(created_at),
  }));

export type Photo = z.output<typeof photoSchema>;

const entrySchema = z
  .object({
    id_: z.uuid(),
    entry_date: isoDateSchema,
    title: z.string().nullable(),
    text: z.string().nullable(),
    photos: z.array(photoSchema),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .transform(({ id_, entry_date, created_at, updated_at, ...rest }) => ({
    ...rest,
    id: id_,
    date: entry_date,
    createdAt: new Date(created_at),
    updatedAt: new Date(updated_at),
  }));

export type Entry = z.output<typeof entrySchema>;

const entriesSchema = z.array(entrySchema);
const entryPageSchema = cursorPageSchema(entrySchema);

const calendarDaySchema = z
  .object({
    entry_date: isoDateSchema,
    entries: z.number().int(),
    photos: z.number().int(),
    videos: z.number().int(),
    cover_url: z.string().nullable(),
  })
  .transform(({ entry_date, cover_url, ...rest }) => ({
    ...rest,
    date: entry_date,
    coverSrc: cover_url === null ? null : photoSrc(cover_url),
  }));

export type CalendarDay = z.output<typeof calendarDaySchema>;

const calendarSchema = z.array(calendarDaySchema);

const foundPhotoSchema = z
  .intersection(photoSchema, z.object({ entry_id: z.uuid(), entry_date: isoDateSchema }))
  .transform(({ entry_id, entry_date, ...photo }) => ({
    ...photo,
    entryId: entry_id,
    entryDate: entry_date,
  }));

export type FoundPhoto = z.output<typeof foundPhotoSchema>;

const tagsSchema = z.array(z.object({ name: z.string(), count: z.number().int() }));

export type TagUsage = z.output<typeof tagsSchema>[number];

/** Поля записи, которые пользователь меняет в редакторе дня */
export interface EntryDraft {
  readonly title: string | null;
  readonly text: string | null;
}

export interface PhotoChanges {
  readonly caption?: string | null;
  readonly tags?: ReadonlyArray<string>;
}

export interface NewPhoto {
  readonly file: Blob;
  readonly caption?: string;
  readonly tags?: ReadonlyArray<string>;
}

/** Записей за один день немного; страница с запасом забирает их одним запросом */
const DAY_PAGE_SIZE = 100;

/** Адрес файла фотографии для img: сервис отдаёт путь от корня Gateway */
export function photoSrc(contentUrl: string): string {
  return `${API_BASE_URL}${contentUrl}`;
}

/** Клиент маршрутов /diary в Gateway */
/** Ответ загрузки: такой же файл уже был в этом дне — сервис вернул имеющееся фото */
const addedPhotoSchema = z.object({ id: z.uuid(), duplicate: z.boolean().default(false) });

export type AddedPhoto = z.output<typeof addedPhotoSchema>;

export class DiaryApi {
  constructor(private readonly client: HttpClient) {}

  calendar(year: number, month: number, signal?: AbortSignal): Promise<CalendarDay[]> {
    return this.client.get("/diary/calendar", calendarSchema, { query: { year, month }, signal });
  }

  /** Записи одного дня в порядке создания */
  async day(date: string, signal?: AbortSignal): Promise<Entry[]> {
    const query = { date_from: date, date_to: date, direction: "asc", limit: DAY_PAGE_SIZE };
    const page = await this.client.get("/diary/entries", entryPageSchema, { query, signal });
    return [...page.items];
  }

  create(date: string, draft: EntryDraft = { title: null, text: null }): Promise<string> {
    return this.client.post("/diary/entries", createdRecordSchema, {
      body: { entry_date: date, ...draft },
    });
  }

  update(id: string, draft: EntryDraft): Promise<void> {
    return this.client.patch(`/diary/entries/${id}`, operationStatusSchema, { body: draft });
  }

  remove(ids: ReadonlyArray<string>): Promise<number> {
    return this.client.post("/diary/entries/bulk-delete", deletedRecordsSchema, { body: ids });
  }

  addPhoto(entryId: string, { file, caption, tags = [] }: NewPhoto): Promise<AddedPhoto> {
    const form = new FormData();
    form.set("file", file);
    if (caption) {
      form.set("caption", caption);
    }
    tags.forEach((tag) => form.append("tags", tag));
    return this.client.post(`/diary/entries/${entryId}/photos`, addedPhotoSchema, {
      body: form,
    });
  }

  updatePhoto(id: string, changes: PhotoChanges): Promise<void> {
    return this.client.patch(`/diary/photos/${id}`, operationStatusSchema, { body: changes });
  }

  deletePhoto(id: string): Promise<void> {
    return this.client.delete(`/diary/photos/${id}`, operationStatusSchema);
  }

  /** Записи прошлых лет за тот же день; дату задаёт браузер в часовом поясе пользователя */
  onThisDay(on: string, signal?: AbortSignal): Promise<Entry[]> {
    return this.client.get("/diary/memories/on-this-day", entriesSchema, {
      query: { on },
      signal,
    });
  }

  randomMemories(limit: number, signal?: AbortSignal): Promise<Entry[]> {
    return this.client.get("/diary/memories/random", entriesSchema, { query: { limit }, signal });
  }

  photosWithTag(tag: string, signal?: AbortSignal): Promise<FoundPhoto[]> {
    return this.client.get("/diary/photos", z.array(foundPhotoSchema), {
      query: { tag },
      signal,
    });
  }

  tags(signal?: AbortSignal): Promise<TagUsage[]> {
    return this.client.get("/diary/tags", tagsSchema, { signal });
  }
}

export const diaryApi = new DiaryApi(gateway);
