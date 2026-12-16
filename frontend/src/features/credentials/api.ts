import { z } from "zod";

import { gateway } from "@/api/gateway";
import {
  createdRecordSchema,
  cursorPageSchema,
  deletedRecordsSchema,
  operationStatusSchema,
} from "@/api/common";
import type { HttpClient } from "@/api/http";
import type { ServiceName } from "@/api/services";

/** Виды записей, совпадают с SecretKind в services/credentials/enums.py */
export const SECRET_KINDS = [
  "password",
  "api_key",
  "token",
  "webhook",
  "server",
  "session",
  "note",
  "custom",
  "link",
] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];

/** Ссылка хранит только название и адрес, как SecretKind.has_value в services/credentials */
export function kindHasValue(kind: SecretKind): boolean {
  return kind !== "link";
}

/** Открытое доп. поле записи: модель API, строка подключения, хост */
const secretFieldSchema = z.object({ name: z.string(), value: z.string() });

export type SecretField = z.output<typeof secretFieldSchema>;

const secretSchema = z
  .object({
    id_: z.uuid(),
    name: z.string(),
    kind: z.enum(SECRET_KINDS),
    key: z.string().nullable(),
    group: z.string().nullable(),
    source: z.string().nullable(),
    username: z.string().nullable(),
    url: z.string().nullable(),
    notes: z.string().nullable(),
    fields: z.array(secretFieldSchema),
    allowed_services: z.array(z.string()),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .transform(({ id_, allowed_services, created_at, updated_at, ...rest }) => ({
    ...rest,
    id: id_,
    allowedServices: allowed_services,
    createdAt: new Date(created_at),
    updatedAt: new Date(updated_at),
  }));

export type Secret = z.output<typeof secretSchema>;

const secretPageSchema = cursorPageSchema(secretSchema);

export type SecretPage = z.output<typeof secretPageSchema>;

const revealedSchema = z.object({ value: z.string() });

const groupsSchema = z.array(z.object({ name: z.string(), count: z.number().int() }));

export type SecretGroup = z.output<typeof groupsSchema>[number];

/** Формат файла экспорта и импорта, совпадает с SecretsExport в services/credentials */
export const EXPORT_FORMAT = "conductor.credentials";
const EXPORT_VERSION = 1;

const exportedSecretSchema = z.object({
  name: z.string(),
  kind: z.enum(SECRET_KINDS),
  group: z.string().nullable(),
  source: z.string().nullable(),
  key: z.string().nullable(),
  username: z.string().nullable(),
  url: z.string().nullable(),
  notes: z.string().nullable(),
  fields: z.array(secretFieldSchema).default([]),
  allowed_services: z.array(z.string()),
  /** У ссылки значения нет */
  value: z.string().nullable(),
});

/** Файл экспорта: его же без изменений принимает импорт */
export const secretsFileSchema = z.object({
  format: z.literal(EXPORT_FORMAT),
  version: z.literal(EXPORT_VERSION),
  exported_at: z.string().optional(),
  items: z.array(exportedSecretSchema),
});

export type SecretsFile = z.output<typeof secretsFileSchema>;

const importResultSchema = z.object({ created: z.number().int(), updated: z.number().int() });

export type ImportResult = z.output<typeof importResultSchema>;

export interface SecretFilter {
  readonly search?: string;
  readonly kind?: SecretKind;
  readonly group?: string;
}

/** Поля записи, которые пользователь задаёт в форме */
export interface SecretDraft {
  readonly name: string;
  readonly kind: SecretKind;
  readonly group: string | null;
  readonly source: string | null;
  readonly username: string | null;
  readonly url: string | null;
  readonly notes: string | null;
  readonly fields: ReadonlyArray<SecretField>;
  readonly key: string | null;
  readonly allowedServices: ReadonlyArray<ServiceName>;
}

export interface NewSecret extends SecretDraft {
  /** Пустое значение у ссылки не отправляется */
  readonly value: string;
}

export interface SecretChanges extends SecretDraft {
  /** Пустое значение оставляет сохранённый секрет без изменений */
  readonly value?: string;
}

const PAGE_SIZE = 50;
const BASE_PATH = "/credentials";

/** Клиент маршрутов /credentials в Gateway */
export class CredentialsApi {
  constructor(private readonly client: HttpClient) {}

  list(filter: SecretFilter, cursor?: string, signal?: AbortSignal): Promise<SecretPage> {
    const query = {
      search: filter.search || undefined,
      kind: filter.kind,
      group: filter.group,
      cursor,
      limit: PAGE_SIZE,
      sort_by: "name",
    };
    return this.client.get(BASE_PATH, secretPageSchema, { query, signal });
  }

  read(id: string, signal?: AbortSignal): Promise<Secret> {
    return this.client.get(`${BASE_PATH}/${id}`, secretSchema, { signal });
  }

  create(secret: NewSecret): Promise<string> {
    return this.client.post(BASE_PATH, createdRecordSchema, { body: toPayload(secret) });
  }

  /** Сервис отвечает служебным статусом без записи; свежие данные читает read */
  update(id: string, changes: SecretChanges): Promise<void> {
    const body = toPayload(changes);
    return this.client.patch(`${BASE_PATH}/${id}`, operationStatusSchema, { body });
  }

  async reveal(id: string): Promise<string> {
    const { value } = await this.client.post(`${BASE_PATH}/${id}/reveal`, revealedSchema);
    return value;
  }

  remove(ids: ReadonlyArray<string>): Promise<number> {
    return this.client.post(`${BASE_PATH}/bulk-delete`, deletedRecordsSchema, { body: ids });
  }

  groups(signal?: AbortSignal): Promise<ReadonlyArray<SecretGroup>> {
    return this.client.get(`${BASE_PATH}/groups`, groupsSchema, { signal });
  }

  /** Все записи с открытыми значениями */
  exportAll(): Promise<SecretsFile> {
    return this.client.get(`${BASE_PATH}/export`, secretsFileSchema);
  }

  importFile(file: SecretsFile): Promise<ImportResult> {
    return this.client.post(`${BASE_PATH}/import`, importResultSchema, { body: file });
  }
}

/** Тело запроса в формате CreateSecret и UpdateSecret; пустое значение не отправляется */
export function toPayload({ allowedServices, value, ...draft }: SecretChanges) {
  return {
    ...draft,
    allowed_services: allowedServices,
    ...(value ? { value } : {}),
  };
}

export const credentialsApi = new CredentialsApi(gateway);
