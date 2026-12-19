import { z } from "zod";

import { CrudClient } from "@/api/crud";
import { gateway } from "@/api/gateway";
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

type SecretField = z.output<typeof secretFieldSchema>;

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

const revealedSchema = z.object({ value: z.string() });

const groupsSchema = z.array(z.object({ name: z.string(), count: z.number().int() }));

export type SecretGroup = z.output<typeof groupsSchema>[number];

/** Формат файла экспорта и импорта, совпадает с SecretsExport в services/credentials */
const EXPORT_FORMAT = "octopus.credentials";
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

/** Формат зашифрованного файла, совпадает с EncryptedSecretsExport в services/credentials */
const ENCRYPTED_EXPORT_FORMAT = "octopus.credentials.encrypted";

/** Пароль файла выгрузки не короче, чем у резервных копий и архивов экспорта */
export const MIN_PASSPHRASE_LENGTH = 12;

/** Зашифрованный паролем файл экспорта: открыто видны только формат и время выгрузки */
export const encryptedSecretsFileSchema = z.object({
  format: z.literal(ENCRYPTED_EXPORT_FORMAT),
  version: z.literal(EXPORT_VERSION),
  exported_at: z.string().nullable().optional(),
  data: z.string().min(1),
});

export type EncryptedSecretsFile = z.output<typeof encryptedSecretsFileSchema>;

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
export class CredentialsApi extends CrudClient<Secret, NewSecret, SecretChanges> {
  constructor(client: HttpClient) {
    super(client, BASE_PATH, secretSchema);
  }

  list(filter: SecretFilter, cursor?: string, signal?: AbortSignal) {
    const query = {
      search: filter.search || undefined,
      kind: filter.kind,
      group: filter.group,
      cursor,
      limit: PAGE_SIZE,
      sort_by: "name",
    };
    return this.page(query, signal);
  }

  async reveal(id: string): Promise<string> {
    const { value } = await this.client.post(`${BASE_PATH}/${id}/reveal`, revealedSchema);
    return value;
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

  /** Все записи файлом, зашифрованным паролем; открытые значения не покидают сервер */
  exportEncrypted(passphrase: string): Promise<EncryptedSecretsFile> {
    return this.client.post(`${BASE_PATH}/export/encrypted`, encryptedSecretsFileSchema, {
      body: { passphrase },
    });
  }

  importEncrypted(file: EncryptedSecretsFile, passphrase: string): Promise<ImportResult> {
    return this.client.post(`${BASE_PATH}/import/encrypted`, importResultSchema, {
      body: { passphrase, file },
    });
  }

  /** Сервис отвечает на PATCH служебным статусом без записи; свежие данные читает get */
  protected override toPayload(fields: SecretChanges) {
    return toPayload(fields);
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
