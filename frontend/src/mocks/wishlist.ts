import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

/** Покупка в формате ReadWish из services/wishlist/schema/item.py */
export interface MockWish {
  id_: string;
  title: string;
  description: string | null;
  url: string | null;
  price: string | null;
  currency: string | null;
  category: string | null;
  priority: "low" | "medium" | "high";
  status: "planned" | "in_progress" | "purchased" | "cancelled";
  target_date: string | null;
  purchased_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Порядок значений перечисления в PostgreSQL задаёт сортировку по приоритету */
const PRIORITY_RANK = { low: 0, medium: 1, high: 2 } as const;

let created = 0;

export function mockWish(fields: Partial<MockWish> & Pick<MockWish, "title">): MockWish {
  // Время создания растёт с каждой позицией, чтобы «Новые сверху» были предсказуемы
  const at = new Date(Date.UTC(2026, 0, 1) + (created += 1) * 60_000).toISOString();
  return {
    id_: crypto.randomUUID(),
    description: null,
    url: null,
    price: null,
    currency: null,
    category: null,
    priority: "medium",
    status: "planned",
    target_date: null,
    purchased_at: null,
    created_at: at,
    updated_at: at,
    ...fields,
  };
}

function demoWishes(): MockWish[] {
  return [
    mockWish({
      title: "Беговые кроссовки",
      price: "12990.00",
      currency: "RUB",
      category: "Спорт",
      priority: "high",
      url: "https://www.example-shop.ru/sneakers",
    }),
    mockWish({
      title: "Кофемашина",
      price: "45000.00",
      currency: "RUB",
      category: "Дом",
      priority: "medium",
      status: "in_progress",
      description: "Капучинатор обязательно",
    }),
    mockWish({
      title: "Электронная книга",
      price: "189.99",
      currency: "USD",
      category: "Техника",
      priority: "low",
      url: "https://store.example.com/reader",
    }),
    mockWish({ title: "Плед", category: "Дом", priority: "low" }),
    mockWish({
      title: "Коврик для йоги",
      price: "2500.00",
      currency: "RUB",
      category: "Спорт",
      status: "purchased",
      purchased_at: "2026-11-20",
    }),
  ];
}

const store = new Map<string, MockWish>();

/** Заменить список покупок; без аргумента — демонстрационные позиции */
export function resetWishes(items: ReadonlyArray<MockWish> = demoWishes()): void {
  store.clear();
  items.forEach((item) => store.set(item.id_, { ...item }));
}

resetWishes();

export function wishes(): MockWish[] {
  return [...store.values()];
}

type SortValue = string | number;

/** Те же ключи, что у вычисляемых колонок price_order и category_rank */
const SORT_VALUES: Record<string, (item: MockWish) => SortValue> = {
  title: (item) => item.title,
  created_at: (item) => item.created_at,
  priority: (item) => PRIORITY_RANK[item.priority],
  price: (item) =>
    item.price === null || item.currency === null
      ? ""
      : `${item.currency}:${String(Math.round(Number(item.price) * 100)).padStart(13, "0")}`,
  category: (item) => item.category ?? "",
};

function compare(a: SortValue, b: SortValue): number {
  return typeof a === "number" && typeof b === "number"
    ? a - b
    : String(a).localeCompare(String(b), "ru");
}

function matches(item: MockWish, params: URLSearchParams): boolean {
  const statuses = params.getAll("status");
  const priorities = params.getAll("priority");
  const category = params.get("category");
  const search = params.get("search")?.toLowerCase();
  const text = [item.title, item.description, item.url, item.category].join(" ").toLowerCase();
  return (
    (!statuses.length || statuses.includes(item.status)) &&
    (!priorities.length || priorities.includes(item.priority)) &&
    (!category || item.category === category) &&
    (!search || text.includes(search))
  );
}

function filtered(request: Request): MockWish[] {
  const params = new URL(request.url).searchParams;
  return wishes().filter((item) => matches(item, params));
}

function categories() {
  const counts = new Map<string, number>();
  wishes().forEach(({ category }) => {
    if (category) {
      counts.set(category, (counts.get(category) ?? 0) + 1);
    }
  });
  return [...counts]
    .sort(([a], [b]) => a.localeCompare(b, "ru"))
    .map(([name, count]) => ({ name, count }));
}

function totals(items: ReadonlyArray<MockWish>) {
  const sums = new Map<string, { total: number; count: number }>();
  items.forEach(({ price, currency }) => {
    if (price !== null && currency !== null) {
      const current = sums.get(currency) ?? { total: 0, count: 0 };
      sums.set(currency, { total: current.total + Number(price), count: current.count + 1 });
    }
  });
  return [...sums]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, { total, count }]) => ({ currency, total: total.toFixed(2), count }));
}

const notFound = () => HttpResponse.json({ detail: "Покупка не найдена" }, { status: 404 });
const url = (path: string) => apiUrl(`/wishlist${path}`);

/** Поддельный Wishlist API; форматы ответов совпадают с services/wishlist/main.py */
export const wishlistHandlers = [
  http.get(url("/items"), ({ request }) => {
    const params = new URL(request.url).searchParams;
    const value = SORT_VALUES[params.get("sort_by") ?? ""];
    const sign = params.get("direction") === "desc" ? -1 : 1;
    const items = filtered(request).sort((a, b) =>
      value ? sign * (compare(value(a), value(b)) || compare(a.id_, b.id_)) : compare(a.id_, b.id_),
    );
    return HttpResponse.json({ items, next_cursor: null });
  }),
  http.post(url("/items"), async ({ request }) => {
    const body = (await request.json()) as Pick<MockWish, "title">;
    const item = mockWish(body);
    store.set(item.id_, item);
    return HttpResponse.json({ id: item.id_ }, { status: 201 });
  }),
  http.post(url("/items/bulk-delete"), async ({ request }) => {
    const ids = (await request.json()) as string[];
    return HttpResponse.json({ deleted: ids.filter((id) => store.delete(id)).length });
  }),
  http.get(url("/items/:id"), ({ params }) => {
    const item = store.get(String(params.id));
    return item ? HttpResponse.json(item) : notFound();
  }),
  http.patch(url("/items/:id"), async ({ params, request }) => {
    const item = store.get(String(params.id));
    if (!item) {
      return notFound();
    }
    const changes = (await request.json()) as Partial<MockWish>;
    const next = { ...item, ...changes, updated_at: new Date().toISOString() };
    // Та же дата покупки, что ставит purchase_policy.py при смене статуса
    if (changes.status !== undefined) {
      next.purchased_at = changes.status === "purchased" ? "2026-12-15" : null;
    }
    store.set(item.id_, next);
    return HttpResponse.json({ status: "ok" });
  }),
  http.get(url("/categories"), () => HttpResponse.json(categories())),
  http.get(url("/totals"), ({ request }) => HttpResponse.json(totals(filtered(request)))),
];
