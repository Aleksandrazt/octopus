import { z } from "zod";

/** Общие ответы сервисов из services/common/schemas: одинаковы у всех CRUD-разделов */

/** CreatedRecord: идентификатор созданной записи */
export const createdRecordSchema = z.object({ id: z.uuid() }).transform(({ id }) => id);

/** DeletedRecords: число удалённых записей после bulk-delete */
export const deletedRecordsSchema = z
  .object({ deleted: z.number().int().nonnegative() })
  .transform(({ deleted }) => deleted);

/** OperationStatus: успешная операция без тела записи, например PATCH */
export const operationStatusSchema = z
  .object({ status: z.literal("ok") })
  .transform(() => undefined);

/** Страница курсорной пагинации: items и next_cursor */
export function cursorPageSchema<T extends z.ZodType>(item: T) {
  return z
    .object({ items: z.array(item), next_cursor: z.string().nullable() })
    .transform(({ items, next_cursor }) => ({ items, nextCursor: next_cursor }));
}

export interface CursorPage<T> {
  readonly items: ReadonlyArray<T>;
  readonly nextCursor: string | null;
}
