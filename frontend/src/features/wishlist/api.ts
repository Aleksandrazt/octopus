import { z } from "zod";

import {
  createdRecordSchema,
  cursorPageSchema,
  deletedRecordsSchema,
  operationStatusSchema,
} from "@/api/common";
import { gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";

/** Совпадают с WishPriority и WishStatus в services/wishlist/enums.py */
export const WISH_PRIORITIES = ["low", "medium", "high"] as const;
export type WishPriority = (typeof WISH_PRIORITIES)[number];

export const WISH_STATUSES = ["planned", "in_progress", "purchased", "cancelled"] as const;
export type WishStatus = (typeof WISH_STATUSES)[number];

/** Совпадают с WishSortField в services/wishlist/schema/item.py */
export type WishSortField = "title" | "created_at" | "priority" | "price" | "category";
export type SortDirection = "asc" | "desc";

/** Сервис отдаёт деньги строкой с двумя знаками, чтобы не терять копейки */
const moneySchema = z.string().regex(/^\d+(\.\d{1,2})?$/);
const isoDateSchema = z.iso.date();

const wishSchema = z
  .object({
    id_: z.uuid(),
    title: z.string(),
    description: z.string().nullable(),
    url: z.string().nullable(),
    price: moneySchema.nullable(),
    currency: z.string().nullable(),
    category: z.string().nullable(),
    priority: z.enum(WISH_PRIORITIES),
    status: z.enum(WISH_STATUSES),
    target_date: isoDateSchema.nullable(),
    purchased_at: isoDateSchema.nullable(),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .transform(({ id_, target_date, purchased_at, created_at, updated_at, ...rest }) => ({
    ...rest,
    id: id_,
    targetDate: target_date,
    purchasedAt: purchased_at,
    createdAt: new Date(created_at),
    updatedAt: new Date(updated_at),
  }));

export type Wish = z.output<typeof wishSchema>;

const wishPageSchema = cursorPageSchema(wishSchema);

export type WishPage = z.output<typeof wishPageSchema>;

const categoriesSchema = z.array(z.object({ name: z.string(), count: z.number().int() }));

export type CategoryUsage = z.output<typeof categoriesSchema>[number];

const totalsSchema = z.array(
  z.object({ currency: z.string(), total: moneySchema, count: z.number().int() }),
);

export type CurrencyTotal = z.output<typeof totalsSchema>[number];

export interface WishFilter {
  readonly search?: string;
  readonly statuses?: ReadonlyArray<WishStatus>;
  readonly priorities?: ReadonlyArray<WishPriority>;
  readonly category?: string;
}

export interface WishSort {
  readonly field: WishSortField;
  readonly direction: SortDirection;
}

/** Поля покупки, которые пользователь задаёт в форме */
export interface WishDraft {
  readonly title: string;
  readonly url: string | null;
  readonly price: string | null;
  readonly currency: string | null;
  readonly category: string | null;
  readonly priority: WishPriority;
  readonly status: WishStatus;
  readonly description: string | null;
  readonly targetDate: string | null;
}

const PAGE_SIZE = 50;
const BASE_PATH = "/wishlist";

/**
 * Параметры фильтра в формате WishFilter. Списки уходят повторяющимися параметрами,
 * поэтому строку запроса собираем сами, а не через Query с одним значением на ключ
 */
function filterParams(filter: WishFilter): URLSearchParams {
  const params = new URLSearchParams();
  if (filter.search) {
    params.set("search", filter.search);
  }
  if (filter.category) {
    params.set("category", filter.category);
  }
  filter.statuses?.forEach((status) => params.append("status", status));
  filter.priorities?.forEach((priority) => params.append("priority", priority));
  return params;
}

function withQuery(path: string, params: URLSearchParams): string {
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/** Клиент маршрутов /wishlist в Gateway */
export class WishlistApi {
  constructor(private readonly client: HttpClient) {}

  list(filter: WishFilter, sort: WishSort, cursor?: string, signal?: AbortSignal) {
    const params = filterParams(filter);
    params.set("sort_by", sort.field);
    params.set("direction", sort.direction);
    params.set("limit", String(PAGE_SIZE));
    if (cursor) {
      params.set("cursor", cursor);
    }
    return this.client.get(withQuery(`${BASE_PATH}/items`, params), wishPageSchema, { signal });
  }

  read(id: string, signal?: AbortSignal): Promise<Wish> {
    return this.client.get(`${BASE_PATH}/items/${id}`, wishSchema, { signal });
  }

  create(draft: WishDraft): Promise<string> {
    return this.client.post(`${BASE_PATH}/items`, createdRecordSchema, { body: toPayload(draft) });
  }

  update(id: string, changes: Partial<WishDraft>): Promise<void> {
    return this.client.patch(`${BASE_PATH}/items/${id}`, operationStatusSchema, {
      body: toPayload(changes),
    });
  }

  remove(ids: ReadonlyArray<string>): Promise<number> {
    return this.client.post(`${BASE_PATH}/items/bulk-delete`, deletedRecordsSchema, { body: ids });
  }

  categories(signal?: AbortSignal): Promise<CategoryUsage[]> {
    return this.client.get(`${BASE_PATH}/categories`, categoriesSchema, { signal });
  }

  totals(filter: WishFilter, signal?: AbortSignal): Promise<CurrencyTotal[]> {
    return this.client.get(withQuery(`${BASE_PATH}/totals`, filterParams(filter)), totalsSchema, {
      signal,
    });
  }
}

/** Тело запроса в формате CreateWish и UpdateWish: пропущенные поля не отправляются */
export function toPayload({ targetDate, ...rest }: Partial<WishDraft>) {
  return { ...rest, ...(targetDate === undefined ? {} : { target_date: targetDate }) };
}

/**
 * Поля, которые пользователь поменял. Неизменённый статус не отправляем: иначе сервис
 * сочтёт его переходом в «куплено» и заменит дату покупки сегодняшней
 */
export function changedFields(initial: WishDraft, draft: WishDraft): Partial<WishDraft> {
  return Object.fromEntries(
    Object.entries(draft).filter(([key, value]) => initial[key as keyof WishDraft] !== value),
  );
}

export const wishlistApi = new WishlistApi(gateway);
