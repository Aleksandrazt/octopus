import { z } from "zod";

import {
  createdRecordSchema,
  cursorPageSchema,
  deletedRecordsSchema,
  operationStatusSchema,
} from "@/api/common";
import { API_BASE_URL, gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";

/** Совпадают с перечислениями в services/publications/enums.py */
export const PUBLICATION_STATUSES = ["draft", "in_progress", "published"] as const;
export type PublicationStatus = (typeof PUBLICATION_STATUSES)[number];

/** Статусы, которые меняются обычной правкой; «выложено» ставится отдельным действием */
export type EditableStatus = Exclude<PublicationStatus, "published">;

export const REVIEW_KINDS = ["proofreading", "reading"] as const;
export type ReviewKind = (typeof REVIEW_KINDS)[number];

export const AI_PROVIDERS = ["openai", "deepseek"] as const;
export type AIProvider = (typeof AI_PROVIDERS)[number];

export const VERSION_SOURCES = ["author", "proofreading"] as const;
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
    post_url: z.string().nullable(),
    published_at: timestampSchema.nullable(),
    diary_entry_id: z.uuid().nullable(),
    source_key: z.string().nullable(),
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
      createdAt: new Date(created_at),
      updatedAt: new Date(updated_at),
    }),
  );

export type Publication = z.output<typeof publicationSchema>;

const publicationPageSchema = cursorPageSchema(publicationSchema);

const versionSchema = z
  .object({
    id_: z.uuid(),
    publication_id: z.uuid(),
    text: z.string(),
    source: z.enum(VERSION_SOURCES),
    provider: z.enum(AI_PROVIDERS).nullable(),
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

const reviewSchema = z
  .object({
    id_: z.uuid(),
    publication_id: z.uuid(),
    provider: z.enum(AI_PROVIDERS),
    kind: z.enum(REVIEW_KINDS),
    source_text: z.string(),
    result: z.string(),
    notes: z.string().nullable(),
    created_at: timestampSchema,
  })
  .transform(({ id_, publication_id, source_text, created_at, ...rest }) => ({
    ...rest,
    id: id_,
    publicationId: publication_id,
    sourceText: source_text,
    createdAt: new Date(created_at),
  }));

export type Review = z.output<typeof reviewSchema>;

const reviewListSchema = z.object({ items: z.array(reviewSchema) }).transform(({ items }) => items);

const providerSchema = z.object({
  provider: z.enum(AI_PROVIDERS),
  name: z.string(),
  configured: z.boolean(),
});

export type ProviderInfo = z.output<typeof providerSchema>;

const providerListSchema = z
  .object({ items: z.array(providerSchema) })
  .transform(({ items }) => items);

const featuresSchema = z.object({ diary: z.boolean() });

const publishResultSchema = z
  .object({ diary_entry_id: z.uuid().nullable(), diary_error: z.string().nullable() })
  .transform(({ diary_entry_id, diary_error }) => ({
    diaryEntryId: diary_entry_id,
    diaryError: diary_error,
  }));

export type PublishResult = z.output<typeof publishResultSchema>;

/** Поля, которые меняет PATCH /publications/{id} */
export interface PublicationChanges {
  readonly title?: string | null;
  readonly text?: string;
  readonly plan?: ReadonlyArray<PlanPoint>;
  readonly status?: EditableStatus;
  readonly postUrl?: string | null;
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

/** Клиент маршрутов /publications в Gateway */
export class PublicationsApi {
  constructor(private readonly client: HttpClient) {}

  list(statuses: ReadonlyArray<PublicationStatus>, cursor?: string, signal?: AbortSignal) {
    const params = new URLSearchParams();
    statuses.forEach((status) => params.append("status", status));
    params.set("sort_by", "updated_at");
    params.set("direction", "desc");
    params.set("limit", String(PAGE_SIZE));
    if (cursor) {
      params.set("cursor", cursor);
    }
    return this.client.get(`${BASE_PATH}?${params.toString()}`, publicationPageSchema, {
      signal,
    });
  }

  get(id: string, signal?: AbortSignal): Promise<Publication> {
    return this.client.get(`${BASE_PATH}/${id}`, publicationSchema, { signal });
  }

  create(title: string | null = null, text = ""): Promise<string> {
    return this.client.post(BASE_PATH, createdRecordSchema, { body: { title, text } });
  }

  update(id: string, changes: PublicationChanges): Promise<void> {
    return this.client.patch(`${BASE_PATH}/${id}`, operationStatusSchema, {
      body: changesPayload(changes),
    });
  }

  remove(ids: ReadonlyArray<string>): Promise<number> {
    return this.client.post(`${BASE_PATH}/bulk-delete`, deletedRecordsSchema, { body: ids });
  }

  features(signal?: AbortSignal): Promise<{ diary: boolean }> {
    return this.client.get(`${BASE_PATH}/features`, featuresSchema, { signal });
  }

  publish(id: string, { postUrl, publishedOn }: PublishRequest): Promise<PublishResult> {
    return this.client.post(`${BASE_PATH}/${id}/publish`, publishResultSchema, {
      body: { post_url: postUrl, ...(publishedOn ? { published_on: publishedOn } : {}) },
    });
  }

  addToDiary(id: string): Promise<string> {
    return this.client.post(`${BASE_PATH}/${id}/diary-entry`, createdRecordSchema);
  }

  addIllustration(id: string, file: File): Promise<string> {
    const form = new FormData();
    form.set("file", file);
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

  providers(signal?: AbortSignal): Promise<ProviderInfo[]> {
    return this.client.get(`${BASE_PATH}/ai-providers`, providerListSchema, { signal });
  }

  review(id: string, provider: AIProvider, kind: ReviewKind): Promise<Review> {
    return this.client.post(`${BASE_PATH}/${id}/reviews`, reviewSchema, {
      body: { provider, kind },
    });
  }

  reviews(id: string, signal?: AbortSignal): Promise<Review[]> {
    return this.client.get(`${BASE_PATH}/${id}/reviews`, reviewListSchema, { signal });
  }
}

/** Адрес файла иллюстрации для <img>: content_url сервиса с префиксом Gateway */
export function illustrationSrc(illustration: Illustration): string {
  return `${API_BASE_URL}${illustration.contentUrl}`;
}

export const publicationsApi = new PublicationsApi(gateway);
