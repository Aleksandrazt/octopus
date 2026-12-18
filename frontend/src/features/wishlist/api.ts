import { z } from "zod";

import { CrudClient } from "@/api/crud";
import { gateway } from "@/api/gateway";
import type { HttpClient, Query } from "@/api/http";
import { hasKey } from "@/lib/choices";

/** Совпадают с WishPriority и WishStatus в services/wishlist/enums.py */
export const WISH_PRIORITIES = ["low", "medium", "high"] as const;
export type WishPriority = (typeof WISH_PRIORITIES)[number];

export const WISH_STATUSES = ["planned", "in_progress", "purchased", "cancelled"] as const;
export type WishStatus = (typeof WISH_STATUSES)[number];

/** Совпадают с WishSortField в services/wishlist/schema/item.py */
type WishSortField = "title" | "created_at" | "priority" | "price" | "category";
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

const categoriesSchema = z.array(z.object({ name: z.string(), count: z.number().int() }));

type CategoryUsage = z.output<typeof categoriesSchema>[number];

const totalsSchema = z.array(
  z.object({ currency: z.string(), total: moneySchema, count: z.number().int() }),
);

type CurrencyTotal = z.output<typeof totalsSchema>[number];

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

/** Параметры фильтра в формате WishFilter: списки уходят повторяющимися параметрами */
function filterQuery(filter: WishFilter): Query {
  return {
    search: filter.search || undefined,
    category: filter.category || undefined,
    status: filter.statuses,
    priority: filter.priorities,
  };
}

/** Клиент маршрутов /wishlist в Gateway */
class WishlistApi extends CrudClient<Wish, WishDraft> {
  constructor(client: HttpClient) {
    super(client, `${BASE_PATH}/items`, wishSchema);
  }

  list(filter: WishFilter, sort: WishSort, cursor?: string, signal?: AbortSignal) {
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

  categories(signal?: AbortSignal): Promise<CategoryUsage[]> {
    return this.client.get(`${BASE_PATH}/categories`, categoriesSchema, { signal });
  }

  totals(filter: WishFilter, signal?: AbortSignal): Promise<CurrencyTotal[]> {
    return this.client.get(`${BASE_PATH}/totals`, totalsSchema, {
      query: filterQuery(filter),
      signal,
    });
  }

  protected override toPayload(fields: Partial<WishDraft>) {
    return toPayload(fields);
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
    Object.entries(draft).filter(
      ([key, value]) => (hasKey(initial, key) ? initial[key] : undefined) !== value,
    ),
  );
}

export const wishlistApi = new WishlistApi(gateway);
