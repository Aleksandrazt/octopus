import { z } from "zod";

import { createdRecordSchema, operationStatusSchema } from "@/api/common";
import { CrudClient } from "@/api/crud";
import { API_BASE_URL, gateway } from "@/api/gateway";
import type { HttpClient, Query } from "@/api/http";
import { uploadFile } from "@/api/upload";
import { hasKey } from "@/lib/choices";

/** Совпадают с TitleKind и TrackStatus в services/tracker/enums.py */
export const TITLE_KINDS = [
  "movie",
  "series",
  "anime",
  "cartoon",
  "game",
  "book",
  "playlist",
  "audiobook",
] as const;
export type TitleKind = (typeof TITLE_KINDS)[number];

export const TRACK_STATUSES = ["planned", "in_progress", "completed", "dropped"] as const;
export type TrackStatus = (typeof TRACK_STATUSES)[number];

/** Совпадают с ItemSortField в services/tracker/schema/item.py */
type ItemSortField = "title" | "created_at" | "updated_at" | "rating" | "creator" | "finished_at";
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

type TrackedImage = z.output<typeof imageSchema>;

const addedImageSchema = z.object({ id: z.uuid(), duplicate: z.boolean().default(false) });

type AddedImage = z.output<typeof addedImageSchema>;

/** Совпадают с MediaKind и PlaybackState в services/tracker/enums.py */
const MEDIA_KINDS = ["video", "document", "audio"] as const;
const PLAYBACK_STATES = ["ready", "preparing", "failed"] as const;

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
  /** Фрагмент главы аудиокниги, если глава разбита на несколько файлов */
  part: z.number().int().nullable(),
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

/** Фильм, серия, глава аудиокниги или книга, прикреплённые к позиции */
export type TrackedMedia = z.output<typeof mediaSchema>;

const addedMediaSchema = z
  .object({ ...mediaFields, duplicate: z.boolean().default(false) })
  .transform(({ duplicate, ...media }) => ({ media: toMedia(media), duplicate }));

type AddedMedia = z.output<typeof addedMediaSchema>;

/** Правка файла: название, номер, основная дорожка и субтитры по умолчанию */
export interface MediaChanges {
  readonly title?: string | null;
  readonly season?: number | null;
  readonly episode?: number | null;
  readonly part?: number | null;
  readonly mainAudio?: number;
  readonly defaultSubtitle?: number | null;
}

const MEDIA_FIELDS: Readonly<Record<keyof MediaChanges, string>> = {
  title: "title",
  season: "season",
  episode: "episode",
  part: "part",
  mainAudio: "main_audio",
  defaultSubtitle: "default_subtitle",
};

const noteSchema = z
  .object({ id_: z.uuid(), text: z.string(), created_at: timestampSchema })
  .transform(({ id_, created_at, ...rest }) => ({ ...rest, id: id_, createdAt: created_at }));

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

const passSchema = z
  .object({
    id_: z.uuid(),
    status: z.enum(TRACK_STATUSES),
    rating: z.number().int().nullable(),
    comment: z.string().nullable(),
    started_at: isoDateSchema.nullable(),
    finished_at: isoDateSchema.nullable(),
    season: z.number().int().nullable(),
    progress: z.number().int().nullable(),
    progress_total: z.number().int().nullable(),
    platform: z.string().nullable(),
    url: z.string().nullable(),
    recommended_by: z.string().nullable(),
    diary_entry_id: z.uuid().nullable(),
    publication_id: z.uuid().nullable(),
  })
  .transform(
    ({
      id_,
      started_at,
      finished_at,
      progress_total,
      recommended_by,
      diary_entry_id,
      publication_id,
      ...rest
    }) => ({
      ...rest,
      id: id_,
      startedAt: started_at,
      finishedAt: finished_at,
      progressTotal: progress_total,
      recommendedBy: recommended_by,
      diaryEntryId: diary_entry_id,
      publicationId: publication_id,
    }),
  );

/**
 * Прошлое прохождение: все поля того раза — итог, даты, оценка, прогресс, мысли,
 * ссылка и ссылки на запись дневника и заготовку поста
 */
export type TrackedPass = z.output<typeof passSchema>;

export type ItemNote = z.output<typeof noteSchema>;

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
    /** Закладка аудиокниги: последний прослушанный файл и следующий за ним */
    last_listened_id: z.uuid().nullable(),
    next_listen_id: z.uuid().nullable(),
    quotes: z.array(quoteSchema),
    notes: z.array(noteSchema),
    passes: z.array(passSchema),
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
      last_listened_id,
      next_listen_id,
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
      lastListenedId: last_listened_id,
      nextListenId: next_listen_id,
      createdAt: new Date(created_at),
      updatedAt: new Date(updated_at),
    }),
  );

export type TrackedItem = z.output<typeof itemSchema>;

/** Материалы одной стороны, которых нет у другой: ReadMaterials в schema/materials.py */
const materialsSchema = z
  .object({
    item_id: z.uuid(),
    item_title: z.string(),
    past_pass: z.number().int().nullable(),
    images: z.array(
      z
        .object({ id_: z.uuid(), caption: z.string().nullable(), content_url: z.string() })
        .transform(({ id_, caption, content_url }) => ({
          id: id_,
          caption,
          contentUrl: content_url,
        })),
    ),
    quotes: z.array(
      z
        .object({ id_: z.uuid(), text: z.string(), source: z.string().nullable() })
        .transform(({ id_, ...rest }) => ({ ...rest, id: id_ })),
    ),
    notes: z.array(z.string()),
  })
  .transform(({ item_id, item_title, past_pass, ...rest }) => ({
    ...rest,
    /** Номер прошлого раза с единицы, если публикация о нём */
    pastPass: past_pass,
    itemId: item_id,
    itemTitle: item_title,
  }));

export type SyncMaterials = z.output<typeof materialsSchema>;

/** Куда переносится новое: путь ресурса трекера с тем, чего там нет */
const SYNC_PATHS = { tracker: "materials", publication: "item-materials" } as const;
export type SyncTarget = keyof typeof SYNC_PATHS;

/** Выбранное для переноса: картинки и цитаты по UUID, заметки — по тексту */
export interface ChosenMaterials {
  readonly images: ReadonlyArray<string>;
  readonly quotes: ReadonlyArray<string>;
  readonly notes: ReadonlyArray<string>;
}

const addedMaterialsSchema = z.object({
  images: z.number().int(),
  quotes: z.number().int(),
  notes: z.number().int(),
  rejected: z.number().int(),
});

export type AddedMaterials = z.output<typeof addedMaterialsSchema>;

const importResultSchema = z.object({
  created: z.number().int(),
  skipped: z.number().int(),
});

export type ImportResult = z.output<typeof importResultSchema>;

const featuresSchema = z.object({ diary: z.boolean(), publications: z.boolean() });

type TrackerFeatures = z.output<typeof featuresSchema>;
const forgottenSchema = z.object({ cleared: z.number().int() });

const topCreatorsSchema = z.array(
  z.object({
    creator: z.string(),
    count: z.number().int(),
    average: z.number(),
    score: z.number(),
  }),
);

type TopCreator = z.output<typeof topCreatorsSchema>[number];

const creatorsSchema = z.array(z.string());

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
/** Совпадает с MAX_IDS_PER_LIST в services/tracker/schema/item.py */
export const MAX_IDS_PER_LIST = 100;
const BASE_PATH = "/tracker";

/** Фильтр списка в параметрах адреса: списки уходят повторяющимися параметрами */
function filterQuery(filter: ItemFilter): Query {
  return {
    kind: filter.kinds,
    status: filter.statuses,
    search: filter.search || undefined,
    creator: filter.creator || undefined,
  };
}

const DRAFT_FIELDS: Readonly<Record<keyof ItemDraft, string>> = {
  kind: "kind",
  title: "title",
  status: "status",
  rating: "rating",
  creator: "creator",
  year: "year",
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
    Object.entries(draft).flatMap(([key, value]) =>
      hasKey(DRAFT_FIELDS, key) ? [[DRAFT_FIELDS[key], value]] : [],
    ),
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
      ([key, value]) => !sameValue(hasKey(initial, key) ? initial[key] : undefined, value),
    ),
  );
}

/** Клиент маршрутов /tracker в Gateway: позиции через общий CRUD и свои маршруты */
class TrackerApi extends CrudClient<TrackedItem, ItemDraft> {
  constructor(client: HttpClient) {
    super(client, `${BASE_PATH}/items`, itemSchema);
  }

  list(filter: ItemFilter, sort: ItemSort, cursor?: string, signal?: AbortSignal) {
    return this.page(
      {
        ...filterQuery(filter),
        sort_by: sort.field,
        direction: sort.direction,
        limit: PAGE_SIZE,
        cursor,
      },
      signal,
    );
  }

  /** Позиции по UUID одним запросом, не больше MAX_IDS_PER_LIST; удалённых в ответе нет */
  async byIds(ids: ReadonlyArray<string>): Promise<ReadonlyArray<TrackedItem>> {
    return (await this.page({ ids, limit: MAX_IDS_PER_LIST })).items;
  }

  protected override toPayload(fields: Partial<ItemDraft>): Record<string, unknown> {
    return toPayload(fields);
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
      Object.entries(changes).flatMap(([key, value]) =>
        hasKey(MEDIA_FIELDS, key) ? [[MEDIA_FIELDS[key], value]] : [],
      ),
    );
    return this.client.patch(`${BASE_PATH}/media/${id}`, mediaSchema, { body });
  }

  /** Поставить закладку аудиокниги: файл прослушан последним, его глава — прогресс */
  markListened(id: string): Promise<void> {
    return this.client.post(`${BASE_PATH}/media/${id}/listened`, operationStatusSchema);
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

  /**
   * Убрать ссылки на заготовки, удалённые в публикациях, и сообщить остальным вид позиции;
   * вернуть число исправленных позиций
   */
  async syncPublicationLinks(): Promise<number> {
    const { cleared } = await this.client.post(
      `${BASE_PATH}/publication-links/sync`,
      forgottenSchema,
    );
    return cleared;
  }

  /** Картинки, цитаты и заметки, которых нет на стороне target, но есть на другой */
  missingMaterials(
    publicationId: string,
    target: SyncTarget,
    signal?: AbortSignal,
  ): Promise<SyncMaterials> {
    return this.client.get(
      `${BASE_PATH}/publications/${publicationId}/${SYNC_PATHS[target]}`,
      materialsSchema,
      { signal },
    );
  }

  /** Перенести выбранное на сторону target; повтор ничего не дублирует */
  addMaterials(
    publicationId: string,
    target: SyncTarget,
    chosen: ChosenMaterials,
  ): Promise<AddedMaterials> {
    return this.client.post(
      `${BASE_PATH}/publications/${publicationId}/${SYNC_PATHS[target]}`,
      addedMaterialsSchema,
      { body: chosen },
    );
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

  updateNote(id: string, text: string): Promise<void> {
    return this.client.patch(`${BASE_PATH}/notes/${id}`, operationStatusSchema, {
      body: { text },
    });
  }

  removeNote(id: string): Promise<void> {
    return this.client.delete(`${BASE_PATH}/notes/${id}`, operationStatusSchema);
  }

  /** Начать завершённое заново: прошлый раз целиком, со ссылками, уходит в историю */
  restart(id: string): Promise<string> {
    return this.client.post(`${BASE_PATH}/items/${id}/restart`, createdRecordSchema);
  }

  /** Переставить кадр: позиция 0 делает его обложкой карточки */
  updateImage(id: string, changes: { position?: number; caption?: string | null }) {
    return this.client.patch(`${BASE_PATH}/images/${id}`, operationStatusSchema, {
      body: changes,
    });
  }

  removeImage(id: string): Promise<void> {
    return this.client.delete(`${BASE_PATH}/images/${id}`, operationStatusSchema);
  }

  importLivelib(file: File): Promise<ImportResult> {
    const form = new FormData();
    form.set("file", file);
    return this.client.post(`${BASE_PATH}/import/livelib`, importResultSchema, { body: form });
  }

  /** Все авторы выбранных видов для подсказок при вводе, частые первыми */
  creators(kinds: ReadonlyArray<TitleKind>, signal?: AbortSignal): Promise<string[]> {
    return this.client.get(`${BASE_PATH}/creators`, creatorsSchema, {
      query: { kind: kinds },
      signal,
    });
  }

  topCreators(kinds: ReadonlyArray<TitleKind>, signal?: AbortSignal): Promise<TopCreator[]> {
    return this.client.get(`${BASE_PATH}/creators/top`, topCreatorsSchema, {
      query: { kind: kinds },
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

export const trackerApi = new TrackerApi(gateway);
