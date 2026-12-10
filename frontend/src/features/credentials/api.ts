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
export const SECRET_KINDS = ["password", "api_key", "token", "session", "note"] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];

const secretSchema = z
  .object({
    id_: z.uuid(),
    name: z.string(),
    kind: z.enum(SECRET_KINDS),
    key: z.string().nullable(),
    username: z.string().nullable(),
    url: z.string().nullable(),
    notes: z.string().nullable(),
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

export interface SecretFilter {
  readonly search?: string;
  readonly kind?: SecretKind;
}

/** Поля записи, которые пользователь задаёт в форме */
export interface SecretDraft {
  readonly name: string;
  readonly kind: SecretKind;
  readonly username: string | null;
  readonly url: string | null;
  readonly notes: string | null;
  readonly key: string | null;
  readonly allowedServices: ReadonlyArray<ServiceName>;
}

export interface NewSecret extends SecretDraft {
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
