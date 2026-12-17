import { z } from "zod";

import {
  createdRecordSchema,
  cursorPageSchema,
  deletedRecordsSchema,
  operationStatusSchema,
} from "@/api/common";
import { API_BASE_URL, gateway } from "@/api/gateway";
import { GatewayUnavailableError, HttpError, type HttpClient } from "@/api/http";

/** Совпадают с TitleKind и TrackStatus в services/tracker/enums.py */
export const TITLE_KINDS = [
  "movie",
  "series",
  "anime",
  "cartoon",
  "game",
  "book",
  "playlist",
] as const;
export type TitleKind = (typeof TITLE_KINDS)[number];

export const TRACK_STATUSES = ["planned", "in_progress", "completed", "dropped"] as const;
export type TrackStatus = (typeof TRACK_STATUSES)[number];

/** Совпадают с ItemSortField в services/tracker/schema/item.py */
export type ItemSortField =
  "title" | "created_at" | "updated_at" | "rating" | "creator" | "finished_at";
export type SortDirection = "asc" | "desc";

const isoDateSchema = z.iso.date();
const timestampSchema = z.iso.datetime({ offset: true });

const imageSchema = z
  .object({
    id_: z.uuid(),
    content_type: z.string(),
    size: z.number().int(),
    caption: z.string().nullable(),
    position: z.number().int(),
    content_url: z.string(),
  })
  .transform(({ id_, content_type, content_url, ...rest }) => ({
    ...rest,
    id: id_,
    contentType: content_type,
    contentUrl: content_url,
  }));

export type TrackedImage = z.output<typeof imageSchema>;

const addedImageSchema = z.object({ id: z.uuid(), duplicate: z.boolean().default(false) });

export type AddedImage = z.output<typeof addedImageSchema>;

/** Совпадают с MediaKind и PlaybackState в services/tracker/enums.py */
export const MEDIA_KINDS = ["video", "document"] as const;
export const PLAYBACK_STATES = ["ready", "preparing", "failed"] as const;
export type PlaybackState = (typeof PLAYBACK_STATES)[number];

const audioTrackSchema = z.object({
  index: z.number().int(),
  codec: z.string().nullable(),
  language: z.string().nullable(),
  title: z.string().nullable(),
  channels: z.number().int().nullable(),
  default: z.boolean(),
});

export type AudioTrack = z.output<typeof audioTrackSchema>;

const subtitleTrackSchema = z.object({
  index: z.number().int(),
  codec: z.string().nullable(),
  language: z.string().nullable(),
  title: z.string().nullable(),
  default: z.boolean(),
  forced: z.boolean(),
  /** Текстовые субтитры: только их браузер покажет */
  text: z.boolean(),
});

export type SubtitleTrack = z.output<typeof subtitleTrackSchema>;

const mediaFields = {
  id_: z.uuid(),
  kind: z.enum(MEDIA_KINDS),
  content_type: z.string(),
  size: z.number().int(),
  file_name: z.string(),
  title: z.string().nullable(),
  season: z.number().int().nullable(),
  episode: z.number().int().nullable(),
  duration: z.number().nullable(),
  main_audio: z.number().int().nullable(),
  default_subtitle: z.number().int().nullable(),
  playback: z.enum(PLAYBACK_STATES),
  playback_error: z.string().nullable(),
  audio_tracks: z.array(audioTrackSchema),
  subtitle_tracks: z.array(subtitleTrackSchema),
  content_url: z.string(),
  stream_url: z.string(),
  subtitles_url: z.string(),
};

type RawMedia = z.output<z.ZodObject<typeof mediaFields>>;

function toMedia({
  id_,
  content_type,
  file_name,
  main_audio,
  default_subtitle,
  playback_error,
  audio_tracks,
  subtitle_tracks,
  content_url,
  stream_url,
  subtitles_url,
  ...rest
}: RawMedia) {
  return {
    ...rest,
    id: id_,
    contentType: content_type,
    fileName: file_name,
    mainAudio: main_audio,
    defaultSubtitle: default_subtitle,
    playbackError: playback_error,
    audioTracks: audio_tracks,
    subtitleTracks: subtitle_tracks,
    contentUrl: content_url,
    streamUrl: stream_url,
    subtitlesUrl: subtitles_url,
  };
}

const mediaSchema = z.object(mediaFields).transform(toMedia);

/** Фильм, серия или книга, прикреплённые к позиции */
export type TrackedMedia = z.output<typeof mediaSchema>;

const addedMediaSchema = z
  .object({ ...mediaFields, duplicate: z.boolean().default(false) })
  .transform(({ duplicate, ...media }) => ({ media: toMedia(media), duplicate }));

export type AddedMedia = z.output<typeof addedMediaSchema>;

/** Правка файла: название, номер, основная дорожка и субтитры по умолчанию */
export interface MediaChanges {
  readonly title?: string | null;
  readonly season?: number | null;
  readonly episode?: number | null;
  readonly mainAudio?: number;
  readonly defaultSubtitle?: number | null;
}

const MEDIA_FIELDS: Readonly<Record<keyof MediaChanges, string>> = {
  title: "title",
  season: "season",
  episode: "episode",
  mainAudio: "main_audio",
  defaultSubtitle: "default_subtitle",
};

const quoteSchema = z
  .object({
    id_: z.uuid(),
    text: z.string(),
    source: z.string().nullable(),
    diary_entry_id: z.uuid().nullable(),
    position: z.number().int(),
  })
  .transform(({ id_, diary_entry_id, ...rest }) => ({
    ...rest,
    id: id_,
    diaryEntryId: diary_entry_id,
  }));

export type TrackedQuote = z.output<typeof quoteSchema>;

export interface QuoteDraft {
  readonly text: string;
  readonly source: string | null;
}

const itemSchema = z
  .object({
    id_: z.uuid(),
    kind: z.enum(TITLE_KINDS),
    title: z.string(),
    status: z.enum(TRACK_STATUSES),
    rating: z.number().int().nullable(),
    creator: z.string().nullable(),
    year: z.number().int().nullable(),
    genres: z.array(z.string()),
    platform: z.string().nullable(),
    season: z.number().int().nullable(),
    progress: z.number().int().nullable(),
    progress_total: z.number().int().nullable(),
    comment: z.string().nullable(),
    url: z.string().nullable(),
    recommended_by: z.string().nullable(),
    started_at: isoDateSchema.nullable(),
    finished_at: isoDateSchema.nullable(),
    diary_entry_id: z.uuid().nullable(),
    publication_id: z.uuid().nullable(),
    imported: z.boolean(),
    images: z.array(imageSchema),
    media: z.array(mediaSchema),
    quotes: z.array(quoteSchema),
    created_at: timestampSchema,
    updated_at: timestampSchema,
  })
  .transform(
    ({
      id_,
      progress_total,
      recommended_by,
      started_at,
      finished_at,
      diary_entry_id,
      publication_id,
      created_at,
      updated_at,
      ...rest
    }) => ({
      ...rest,
      id: id_,
      progressTotal: progress_total,
      recommendedBy: recommended_by,
      startedAt: started_at,
      finishedAt: finished_at,
      diaryEntryId: diary_entry_id,
      publicationId: publication_id,
      createdAt: new Date(created_at),
      updatedAt: new Date(updated_at),
    }),
  );

export type TrackedItem = z.output<typeof itemSchema>;

const itemPageSchema = cursorPageSchema(itemSchema);

export type ItemPage = z.output<typeof itemPageSchema>;

const importResultSchema = z.object({
  created: z.number().int(),
  skipped: z.number().int(),
});

export type ImportResult = z.output<typeof importResultSchema>;

const featuresSchema = z.object({ diary: z.boolean(), publications: z.boolean() });

export type TrackerFeatures = z.output<typeof featuresSchema>;
const forgottenSchema = z.object({ cleared: z.number().int() });

const topCreatorsSchema = z.array(
  z.object({
    creator: z.string(),
    count: z.number().int(),
    average: z.number(),
    score: z.number(),
  }),
);

export type TopCreator = z.output<typeof topCreatorsSchema>[number];

export interface ItemFilter {
  readonly kinds: ReadonlyArray<TitleKind>;
  readonly statuses?: ReadonlyArray<TrackStatus>;
  readonly search?: string;
  readonly creator?: string;
}

export interface ItemSort {
  readonly field: ItemSortField;
  readonly direction: SortDirection;
}

/** Поля позиции, которые пользователь задаёт в форме */
export interface ItemDraft {
  readonly kind: TitleKind;
  readonly title: string;
  readonly status: TrackStatus;
  readonly rating: number | null;
  readonly creator: string | null;
  readonly year: number | null;
  readonly genres: ReadonlyArray<string>;
  readonly platform: string | null;
  readonly season: number | null;
  readonly progress: number | null;
  readonly progressTotal: number | null;
  readonly comment: string | null;
  readonly url: string | null;
  readonly recommendedBy: string | null;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
}

const PAGE_SIZE = 60;
const BASE_PATH = "/tracker";

/** Списки уходят повторяющимися параметрами, поэтому строку запроса собираем сами */
function filterParams(filter: ItemFilter): URLSearchParams {
  const params = new URLSearchParams();
  filter.kinds.forEach((kind) => params.append("kind", kind));
  filter.statuses?.forEach((status) => params.append("status", status));
  if (filter.search) {
    params.set("search", filter.search);
  }
  if (filter.creator) {
    params.set("creator", filter.creator);
  }
  return params;
}

const DRAFT_FIELDS: Readonly<Record<keyof ItemDraft, string>> = {
  kind: "kind",
  title: "title",
  status: "status",
  rating: "rating",
  creator: "creator",
  year: "year",
  genres: "genres",
  platform: "platform",
  season: "season",
  progress: "progress",
  progressTotal: "progress_total",
  comment: "comment",
  url: "url",
  recommendedBy: "recommended_by",
  startedAt: "started_at",
  finishedAt: "finished_at",
};

/** Тело запроса в формате CreateItem и UpdateItem: пропущенные поля не отправляются */
export function toPayload(draft: Partial<ItemDraft>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(draft).map(([key, value]) => [DRAFT_FIELDS[key as keyof ItemDraft], value]),
  );
}

function sameValue(a: unknown, b: unknown): boolean {
  return Array.isArray(a) && Array.isArray(b) ? a.join("\n") === b.join("\n") : a === b;
}

/**
 * Поля, которые пользователь поменял. Неизменённый статус не отправляем: иначе сервис
 * сочтёт его переходом и перезапишет даты
 */
export function changedFields(initial: ItemDraft, draft: ItemDraft): Partial<ItemDraft> {
  return Object.fromEntries(
    Object.entries(draft).filter(
      ([key, value]) => !sameValue(initial[key as keyof ItemDraft], value),
    ),
  );
}

/** Клиент маршрутов /tracker в Gateway */
export class TrackerApi {
  constructor(private readonly client: HttpClient) {}

  list(filter: ItemFilter, sort: ItemSort, cursor?: string, signal?: AbortSignal) {
    const params = filterParams(filter);
    params.set("sort_by", sort.field);
    params.set("direction", sort.direction);
    params.set("limit", String(PAGE_SIZE));
    if (cursor) {
      params.set("cursor", cursor);
    }
    return this.client.get(`${BASE_PATH}/items?${params.toString()}`, itemPageSchema, { signal });
  }

  create(draft: ItemDraft): Promise<string> {
    return this.client.post(`${BASE_PATH}/items`, createdRecordSchema, { body: toPayload(draft) });
  }

  update(id: string, changes: Partial<ItemDraft>): Promise<void> {
    return this.client.patch(`${BASE_PATH}/items/${id}`, operationStatusSchema, {
      body: toPayload(changes),
    });
  }

  remove(ids: ReadonlyArray<string>): Promise<number> {
    return this.client.post(`${BASE_PATH}/items/bulk-delete`, deletedRecordsSchema, { body: ids });
  }

  /** Прикрепить кадр; такой же кадр позиции второй раз не сохраняется */
  addImage(itemId: string, file: File): Promise<AddedImage> {
    const form = new FormData();
    form.set("file", file);
    return this.client.post(`${BASE_PATH}/items/${itemId}/images`, addedImageSchema, {
      body: form,
    });
  }

  /**
   * Прикрепить фильм, серию или книгу. Файл уходит телом запроса без multipart, потоком:
   * фильмы весят гигабайты. XMLHttpRequest, а не fetch — ради хода загрузки
   */
  async addMedia(
    itemId: string,
    file: File,
    onProgress?: (fraction: number) => void,
    signal?: AbortSignal,
  ): Promise<AddedMedia> {
    const url = this.client.url(`${BASE_PATH}/items/${itemId}/media`, { name: file.name });
    return addedMediaSchema.parse(await uploadFile(url, file, onProgress, signal));
  }

  updateMedia(id: string, changes: MediaChanges): Promise<TrackedMedia> {
    const body = Object.fromEntries(
      Object.entries(changes).map(([key, value]) => [
        MEDIA_FIELDS[key as keyof MediaChanges],
        value,
      ]),
    );
    return this.client.patch(`${BASE_PATH}/media/${id}`, mediaSchema, { body });
  }

  removeMedia(id: string): Promise<void> {
    return this.client.delete(`${BASE_PATH}/media/${id}`, operationStatusSchema);
  }

  /** Подключены ли дневник и публикации: без них нет кнопок записи и заготовки поста */
  features(signal?: AbortSignal): Promise<TrackerFeatures> {
    return this.client.get(`${BASE_PATH}/features`, featuresSchema, { signal });
  }

  /** Записать завершённое в дневник; повторный вызов вернёт ту же запись */
  addToDiary(id: string): Promise<string> {
    return this.client.post(`${BASE_PATH}/items/${id}/diary-entry`, createdRecordSchema);
  }

  /** Убрать ссылки на записи, удалённые в дневнике; вернуть число исправленных позиций */
  async syncDiaryLinks(): Promise<number> {
    const { cleared } = await this.client.post(`${BASE_PATH}/diary-links/sync`, forgottenSchema);
    return cleared;
  }

  /** Создать заготовку поста о позиции; повторный вызов вернёт ту же заготовку */
  createPublicationDraft(id: string): Promise<string> {
    return this.client.post(`${BASE_PATH}/items/${id}/publication-draft`, createdRecordSchema);
  }

  /** Убрать ссылки на заготовки, удалённые в публикациях; вернуть число исправленных позиций */
  async syncPublicationLinks(): Promise<number> {
    const { cleared } = await this.client.post(
      `${BASE_PATH}/publication-links/sync`,
      forgottenSchema,
    );
    return cleared;
  }

  addQuote(itemId: string, quote: QuoteDraft): Promise<string> {
    return this.client.post(`${BASE_PATH}/items/${itemId}/quotes`, createdRecordSchema, {
      body: quote,
    });
  }

  updateQuote(id: string, changes: QuoteDraft): Promise<void> {
    return this.client.patch(`${BASE_PATH}/quotes/${id}`, operationStatusSchema, {
      body: changes,
    });
  }

  /** Записать цитату в дневник отдельной записью; повторный вызов вернёт ту же запись */
  addQuoteToDiary(id: string): Promise<string> {
    return this.client.post(`${BASE_PATH}/quotes/${id}/diary-entry`, createdRecordSchema);
  }

  removeQuote(id: string): Promise<void> {
    return this.client.delete(`${BASE_PATH}/quotes/${id}`, operationStatusSchema);
  }

  removeImage(id: string): Promise<void> {
    return this.client.delete(`${BASE_PATH}/images/${id}`, operationStatusSchema);
  }

  importLivelib(file: File): Promise<ImportResult> {
    const form = new FormData();
    form.set("file", file);
    return this.client.post(`${BASE_PATH}/import/livelib`, importResultSchema, { body: form });
  }

  topCreators(kinds: ReadonlyArray<TitleKind>, signal?: AbortSignal): Promise<TopCreator[]> {
    const params = new URLSearchParams();
    kinds.forEach((kind) => params.append("kind", kind));
    return this.client.get(`${BASE_PATH}/creators/top?${params.toString()}`, topCreatorsSchema, {
      signal,
    });
  }
}

/** Адрес файла изображения для <img>: content_url сервиса с префиксом Gateway */
export function imageSrc(image: TrackedImage): string {
  return `${API_BASE_URL}${image.contentUrl}`;
}

/** Адрес содержимого файла позиции: исходник, видео для проигрывателя или субтитры */
export function mediaSrc(path: string): string {
  return `${API_BASE_URL}${path}`;
}

/** Адрес субтитров дорожки в WebVTT */
export function subtitleSrc(media: TrackedMedia, track: SubtitleTrack): string {
  return mediaSrc(`${media.subtitlesUrl}/${track.index}`);
}

const uploadErrorSchema = z.object({ detail: z.string() });

/** Ошибка ответа загрузки в том же виде, что у HttpClient */
function uploadError(request: XMLHttpRequest): HttpError {
  const parsed = uploadErrorSchema.safeParse(safeJson(request.responseText));
  return new HttpError(
    request.status,
    parsed.success ? parsed.data.detail : `Файл не загрузился (код ${request.status})`,
  );
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Отправить файл телом POST-запроса и сообщать долю отправленного */
function uploadFile(
  url: string,
  file: File,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", url);
    request.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress?.(event.loaded / event.total);
      }
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) {
        resolve(safeJson(request.responseText));
      } else {
        reject(uploadError(request));
      }
    };
    request.onerror = () => reject(new GatewayUnavailableError(new Error("upload failed")));
    request.onabort = () => reject(new DOMException("Загрузка отменена", "AbortError"));
    signal?.addEventListener("abort", () => request.abort(), { once: true });
    request.send(file);
  });
}

export const trackerApi = new TrackerApi(gateway);
