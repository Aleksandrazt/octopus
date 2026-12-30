import { z } from "zod";

import { createdRecordSchema, operationStatusSchema } from "@/api/common";
import { CrudClient } from "@/api/crud";
import { API_BASE_URL, gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";

/** Совпадают с перечислениями в services/publications/enums.py */
const PUBLICATION_STATUSES = ["draft", "in_progress", "published"] as const;
export type PublicationStatus = (typeof PUBLICATION_STATUSES)[number];
export const PUBLICATION_KINDS = ["post", "fiction"] as const;
export type PublicationKind = (typeof PUBLICATION_KINDS)[number];

/** Статусы, которые меняются обычной правкой; «выложено» ставится отдельным действием */
export type EditableStatus = Exclude<PublicationStatus, "published">;

/** Откуда взялась публикация; совпадает с SourceKind в services/publications/enums.py */
export const SOURCE_KINDS = ["tracker", "notes", "none"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

const VERSION_SOURCES = ["author", "proofreading"] as const;
export type VersionSource = (typeof VERSION_SOURCES)[number];

const timestampSchema = z.iso.datetime({ offset: true });

const illustrationSchema = z
  .object({
    id_: z.uuid(),
    content_type: z.string(),
    size: z.number().int(),
    caption: z.string().nullable(),
    position: z.number().int(),
    created_at: timestampSchema,
    content_url: z.string(),
  })
  .transform(({ id_, content_type, content_url, created_at, ...rest }) => ({
    ...rest,
    id: id_,
    contentType: content_type,
    contentUrl: content_url,
    createdAt: new Date(created_at),
  }));

export type Illustration = z.output<typeof illustrationSchema>;

const quoteSchema = z
  .object({
    id_: z.uuid(),
    text: z.string(),
    source: z.string().nullable(),
    position: z.number().int(),
    created_at: timestampSchema,
  })
  .transform(({ id_, created_at, ...rest }) => ({
    ...rest,
    id: id_,
    createdAt: new Date(created_at),
  }));

export type Quote = z.output<typeof quoteSchema>;

/** Пункт плана поста; совпадает с PlanPoint в services/publications */
const planPointSchema = z.object({ text: z.string(), done: z.boolean() });

export type PlanPoint = z.output<typeof planPointSchema>;

const publicationSchema = z
  .object({
    id_: z.uuid(),
    title: z.string().nullable(),
    text: z.string(),
    // Сервис до плана поста его не отдаёт
    plan: z.array(planPointSchema).default([]),
    status: z.enum(PUBLICATION_STATUSES),
    // Сервис до деления на виды его не отдаёт: всё прежнее — посты
    kind: z.enum(PUBLICATION_KINDS).default("post"),
    post_url: z.string().nullable(),
    published_at: timestampSchema.nullable(),
    diary_entry_id: z.uuid().nullable(),
    source_key: z.string().nullable(),
    // Сервис до типов источника его не отдаёт
    source_type: z.string().nullable().default(null),
    // Сервис до тегов их не отдаёт
    tags: z.array(z.string()).default([]),
    illustrations: z.array(illustrationSchema),
    quotes: z.array(quoteSchema),
    created_at: timestampSchema,
    updated_at: timestampSchema,
  })
  .transform(
    ({
      id_,
      post_url,
      published_at,
      diary_entry_id,
      source_key,
      source_type,
      created_at,
      updated_at,
      ...rest
    }) => ({
      ...rest,
      id: id_,
      postUrl: post_url,
      publishedAt: published_at ? new Date(published_at) : null,
      diaryEntryId: diary_entry_id,
      sourceKey: source_key,
      sourceType: source_type,
      createdAt: new Date(created_at),
      updatedAt: new Date(updated_at),
    }),
  );

export type Publication = z.output<typeof publicationSchema>;

const versionSchema = z
  .object({
    id_: z.uuid(),
    publication_id: z.uuid(),
    text: z.string(),
    source: z.enum(VERSION_SOURCES),
    created_at: timestampSchema,
  })
  .transform(({ id_, publication_id, created_at, ...rest }) => ({
    ...rest,
    id: id_,
    publicationId: publication_id,
    createdAt: new Date(created_at),
  }));

export type TextVersion = z.output<typeof versionSchema>;

const versionListSchema = z
  .object({ items: z.array(versionSchema) })
  .transform(({ items }) => items);

const featuresSchema = z.object({ diary: z.boolean() });

const tagsSchema = z.array(z.object({ name: z.string(), count: z.number().int() }));
export type TagUsage = z.output<typeof tagsSchema>[number];

const publishResultSchema = z
  .object({ diary_entry_id: z.uuid().nullable(), diary_error: z.string().nullable() })
  .transform(({ diary_entry_id, diary_error }) => ({
    diaryEntryId: diary_entry_id,
    diaryError: diary_error,
  }));

type PublishResult = z.output<typeof publishResultSchema>;

/** Поля, которые меняет PATCH /publications/{id} */
/** Новая публикация: без названия и текста, если их ещё нет */
interface NewPublication {
  readonly title: string | null;
  readonly text: string;
  readonly kind: PublicationKind;
}

export interface PublicationChanges {
  readonly title?: string | null;
  readonly text?: string;
  readonly plan?: ReadonlyArray<PlanPoint>;
  readonly status?: EditableStatus;
  readonly kind?: PublicationKind;
  readonly tags?: ReadonlyArray<string>;
  readonly postUrl?: string | null;
}

/** Отбор списка: стадии и вид обязательны, источник, его тип и тег — по желанию */
export interface PublicationFilter {
  readonly statuses: ReadonlyArray<PublicationStatus>;
  readonly kind: PublicationKind;
  readonly source?: SourceKind;
  /** Тип источника со слов его раздела, например вид позиции трекера */
  readonly sourceType?: string;
  readonly tag?: string;
}

export interface PublishRequest {
  readonly postUrl: string | null;
  readonly publishedOn: string | null;
}

export interface QuoteDraft {
  readonly text: string;
  readonly source: string | null;
}

const PAGE_SIZE = 50;
const BASE_PATH = "/publications";

function changesPayload({ postUrl, ...rest }: PublicationChanges): Record<string, unknown> {
  return postUrl === undefined ? rest : { ...rest, post_url: postUrl };
}

/** Клиент маршрутов /publications в Gateway: публикации через общий CRUD и свои маршруты */
class PublicationsApi extends CrudClient<Publication, NewPublication, PublicationChanges> {
  constructor(client: HttpClient) {
    super(client, BASE_PATH, publicationSchema);
  }

  list(
    { statuses, kind, source, sourceType, tag }: PublicationFilter,
    cursor?: string,
    signal?: AbortSignal,
  ) {
    return this.page(
      {
        status: statuses,
        kind,
        source,
        source_type: sourceType,
        tag,
        sort_by: "updated_at",
        direction: "desc",
        limit: PAGE_SIZE,
        cursor,
      },
      signal,
    );
  }

  protected override toPayload(fields: PublicationChanges): Record<string, unknown> {
    return changesPayload(fields);
  }

  features(signal?: AbortSignal): Promise<{ diary: boolean }> {
    return this.client.get(`${BASE_PATH}/features`, featuresSchema, { signal });
  }

  tags(signal?: AbortSignal): Promise<TagUsage[]> {
    return this.client.get(`${BASE_PATH}/tags`, tagsSchema, { signal });
  }

  sourceTypes(signal?: AbortSignal): Promise<TagUsage[]> {
    return this.client.get(`${BASE_PATH}/source-types`, tagsSchema, { signal });
  }

  publish(id: string, { postUrl, publishedOn }: PublishRequest): Promise<PublishResult> {
    return this.client.post(`${BASE_PATH}/${id}/publish`, publishResultSchema, {
      body: { post_url: postUrl, ...(publishedOn ? { published_on: publishedOn } : {}) },
    });
  }

  addToDiary(id: string): Promise<string> {
    return this.client.post(`${BASE_PATH}/${id}/diary-entry`, createdRecordSchema);
  }

  addIllustration(
    id: string,
    file: File,
    details: { readonly caption?: string | null; readonly sourceKey?: string } = {},
  ): Promise<string> {
    const form = new FormData();
    form.set("file", file);
    if (details.caption) form.set("caption", details.caption);
    // Тот же источник сервис не дублирует: повторный перенос картинки безопасен
    if (details.sourceKey) form.set("source_key", details.sourceKey);
    return this.client.post(`${BASE_PATH}/${id}/illustrations`, createdRecordSchema, {
      body: form,
    });
  }

  updateIllustration(
    id: string,
    changes: { readonly position?: number; readonly caption?: string | null },
  ): Promise<void> {
    return this.client.patch(`${BASE_PATH}/illustrations/${id}`, operationStatusSchema, {
      body: changes,
    });
  }

  removeIllustration(id: string): Promise<void> {
    return this.client.delete(`${BASE_PATH}/illustrations/${id}`, operationStatusSchema);
  }

  addQuote(id: string, quote: QuoteDraft): Promise<string> {
    return this.client.post(`${BASE_PATH}/${id}/quotes`, createdRecordSchema, { body: quote });
  }

  updateQuote(id: string, changes: Partial<QuoteDraft> & { position?: number }): Promise<void> {
    return this.client.patch(`${BASE_PATH}/quotes/${id}`, operationStatusSchema, {
      body: changes,
    });
  }

  removeQuote(id: string): Promise<void> {
    return this.client.delete(`${BASE_PATH}/quotes/${id}`, operationStatusSchema);
  }

  versions(id: string, signal?: AbortSignal): Promise<TextVersion[]> {
    return this.client.get(`${BASE_PATH}/${id}/versions`, versionListSchema, { signal });
  }

  saveVersion(id: string): Promise<string> {
    return this.client.post(`${BASE_PATH}/${id}/versions`, createdRecordSchema);
  }

  restoreVersion(versionId: string): Promise<void> {
    return this.client.post(`${BASE_PATH}/versions/${versionId}/restore`, operationStatusSchema);
  }
}

/** Адрес файла иллюстрации для <img>: content_url сервиса с префиксом Gateway */
export function illustrationSrc(illustration: Illustration): string {
  return `${API_BASE_URL}${illustration.contentUrl}`;
}

export const publicationsApi = new PublicationsApi(gateway);
