import type { z } from "zod";

import {
  createdRecordSchema,
  type CursorPage,
  cursorPageSchema,
  deletedRecordsSchema,
  operationStatusSchema,
} from "./common";
import type { HttpClient, Query } from "./http";

/**
 * Клиент типовых CRUD-маршрутов сервиса из services/common/crud_routes.py: список страницами,
 * запись по id, создание, изменение и удаление через bulk-delete. Клиент раздела наследует
 * его, добавляет свои маршруты и при другом формате тела переопределяет toPayload
 *
 * T — запись в ответе, D — черновик для создания, C — изменения для PATCH
 */
export class CrudClient<T, D extends object, C extends object = Partial<D>> {
  constructor(
    protected readonly client: HttpClient,
    protected readonly path: string,
    protected readonly itemSchema: z.ZodType<T>,
  ) {}

  /** Страница списка: параметры фильтра, сортировки, курсора и размера страницы */
  protected page(query: Query, signal?: AbortSignal): Promise<CursorPage<T>> {
    return this.client.get(this.path, cursorPageSchema(this.itemSchema), { query, signal });
  }

  get(id: string, signal?: AbortSignal): Promise<T> {
    return this.client.get(this.itemPath(id), this.itemSchema, { signal });
  }

  create(draft: D): Promise<string> {
    return this.client.post(this.path, createdRecordSchema, { body: this.toPayload(draft) });
  }

  update(id: string, changes: C): Promise<void> {
    return this.client.patch(this.itemPath(id), operationStatusSchema, {
      body: this.toPayload(changes),
    });
  }

  /** Удалить записи одним запросом; ответ — сколько удалено */
  removeMany(ids: ReadonlyArray<string>): Promise<number> {
    return this.client.post(`${this.path}/bulk-delete`, deletedRecordsSchema, { body: ids });
  }

  remove(id: string): Promise<number> {
    return this.removeMany([id]);
  }

  /** Тело запроса в именах API; по умолчанию поля уходят как есть */
  protected toPayload(fields: D | C): unknown {
    return fields;
  }

  protected itemPath(id: string): string {
    return `${this.path}/${id}`;
  }
}
