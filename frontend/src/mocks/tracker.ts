import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

type Kind = "movie" | "series" | "anime" | "cartoon" | "game" | "book" | "playlist";
type Status = "planned" | "in_progress" | "completed" | "dropped";

/** Изображение в формате ReadImage из services/tracker/schema/item.py */
export interface MockImage {
  id_: string;
  content_type: string;
  size: number;
  caption: string | null;
  position: number;
  created_at: string;
  content_url: string;
}

/** Позиция в формате ReadItem из services/tracker/schema/item.py */
export interface MockItem {
  id_: string;
  kind: Kind;
  title: string;
  status: Status;
  rating: number | null;
  creator: string | null;
  year: number | null;
  genres: string[];
  platform: string | null;
  season: number | null;
  progress: number | null;
  progress_total: number | null;
  comment: string | null;
  url: string | null;
  recommended_by: string | null;
  started_at: string | null;
  finished_at: string | null;
  diary_entry_id: string | null;
  imported: boolean;
  images: MockImage[];
  created_at: string;
  updated_at: string;
}

/** Та же дата, что подставляет status_policy.py в тестах интерфейса */
export const MOCK_TODAY = "2026-12-15";
const TOP_THRESHOLD = 3;

let created = 0;

export function mockItem(fields: Partial<MockItem> & Pick<MockItem, "title" | "kind">): MockItem {
  // Время создания растёт с каждой позицией, чтобы «Новые сверху» были предсказуемы
  const at = new Date(Date.UTC(2026, 0, 1) + (created += 1) * 60_000).toISOString();
  return {
    id_: crypto.randomUUID(),
    status: "planned",
    rating: null,
    creator: null,
    year: null,
    genres: [],
    platform: null,
    season: null,
    progress: null,
    progress_total: null,
    comment: null,
    url: null,
    recommended_by: null,
    started_at: null,
    finished_at: null,
    diary_entry_id: null,
    imported: false,
    images: [],
    created_at: at,
    updated_at: at,
    ...fields,
  };
}

export function mockImage(caption: string | null = null): MockImage {
  const id = crypto.randomUUID();
  return {
    id_: id,
    content_type: "image/png",
    size: 10,
    caption,
    position: 0,
    created_at: new Date(Date.UTC(2026, 0, 1)).toISOString(),
    content_url: `/tracker/images/${id}/content`,
  };
}

const store = new Map<string, MockItem>();
/** Ключи импорта LiveLib: повторный импорт пропускает уже добавленные книги */
const imported = new Set<string>();
/** Записи поддельного дневника, на которые ссылаются позиции */
const diaryEntries = new Set<string>();
let diaryConnected = true;

/** Демо-позиции для режима mock: по нескольку во всех вкладках и статусах */
function demoItems(): MockItem[] {
  return [
    mockItem({
      kind: "playlist",
      title: "Лекции по алгоритмам",
      creator: "Computer Science Center",
      status: "in_progress",
      url: "https://www.youtube.com/playlist?list=PLdemo",
      progress: 7,
      progress_total: 40,
    }),
    mockItem({
      kind: "movie",
      title: "Сталкер",
      creator: "Андрей Тарковский",
      year: 1979,
      genres: ["драма", "фантастика"],
      status: "completed",
      rating: 10,
      finished_at: "2026-11-02",
      comment: "Пересмотреть осенью",
    }),
    mockItem({
      kind: "movie",
      title: "Солярис",
      creator: "Андрей Тарковский",
      rating: 9,
      status: "completed",
    }),
    mockItem({ kind: "movie", title: "Зеркало", creator: "Андрей Тарковский", year: 1974 }),
    mockItem({
      kind: "anime",
      title: "Провожающая в последний путь Фрирен",
      creator: "Madhouse",
      status: "in_progress",
      season: 1,
      progress: 12,
      progress_total: 28,
    }),
    mockItem({ kind: "series", title: "Тьма", status: "dropped", season: 2, progress: 3 }),
    mockItem({
      kind: "game",
      title: "Hollow Knight",
      creator: "Team Cherry",
      platform: "Switch",
      status: "in_progress",
    }),
    mockItem({
      kind: "book",
      title: "Тихий Дон",
      creator: "Михаил Шолохов",
      rating: 8,
      status: "completed",
      finished_at: "2026-12-01",
    }),
    mockItem({
      kind: "book",
      title: "Мастер и Маргарита",
      creator: "Михаил Булгаков",
      status: "in_progress",
      progress: 120,
      progress_total: 480,
    }),
  ];
}

export function resetTracker(
  items: ReadonlyArray<MockItem> = demoItems(),
  { diary = true }: { diary?: boolean } = {},
) {
  store.clear();
  imported.clear();
  diaryEntries.clear();
  diaryConnected = diary;
  items.forEach((item) => {
    store.set(item.id_, item);
    if (item.diary_entry_id) {
      diaryEntries.add(item.diary_entry_id);
    }
  });
}

/** Удалить запись в поддельном дневнике, как будто её стёрли в разделе «Дневник» */
export function deleteMockDiaryEntry(entryId: string) {
  diaryEntries.delete(entryId);
}

resetTracker();

export function trackerItems(): MockItem[] {
  return [...store.values()];
}

const SORT_VALUES: Record<string, (item: MockItem) => string | number> = {
  title: (item) => item.title,
  created_at: (item) => item.created_at,
  updated_at: (item) => item.updated_at,
  rating: (item) => item.rating ?? 0,
  // Как creator_rank сервиса: без автора — в конце
  creator: (item) => (item.creator === null ? "1" : `0${item.creator}`),
  finished_at: (item) => item.finished_at ?? "0001-01-01",
};

function compare(a: string | number, b: string | number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function filtered(request: Request): MockItem[] {
  const params = new URL(request.url).searchParams;
  const kinds = params.getAll("kind");
  const statuses = params.getAll("status");
  const search = params.get("search")?.toLowerCase();
  const creator = params.get("creator");
  return trackerItems().filter(
    (item) =>
      (!kinds.length || kinds.includes(item.kind)) &&
      (!statuses.length || statuses.includes(item.status)) &&
      (!creator || item.creator === creator) &&
      (!search ||
        [item.title, item.creator, item.comment].some((value) =>
          value?.toLowerCase().includes(search),
        )),
  );
}

/** Те же даты, что ставит status_policy.py при смене статуса */
function withStatusDates(item: MockItem, changes: Partial<MockItem>): MockItem {
  if (changes.status === undefined) {
    return item;
  }
  const finished = changes.status === "completed" || changes.status === "dropped";
  return {
    ...item,
    finished_at: finished ? (changes.finished_at ?? MOCK_TODAY) : null,
    started_at: changes.status === "in_progress" && !item.started_at ? MOCK_TODAY : item.started_at,
  };
}

/** Тот же байесовский топ, что в services/tracker/top_creators.py */
function topCreators(items: ReadonlyArray<MockItem>) {
  const groups = new Map<string, number[]>();
  items
    .filter((item) => item.creator && item.rating !== null)
    .forEach((item) => {
      const ratings = groups.get(item.creator ?? "") ?? [];
      groups.set(item.creator ?? "", [...ratings, item.rating ?? 0]);
    });
  const all = [...groups.values()].flat();
  const overall = all.length ? all.reduce((sum, value) => sum + value, 0) / all.length : 0;
  return [...groups.entries()]
    .map(([creator, ratings]) => {
      const average = ratings.reduce((sum, value) => sum + value, 0) / ratings.length;
      const score =
        (ratings.length * average + TOP_THRESHOLD * overall) / (ratings.length + TOP_THRESHOLD);
      return { creator, count: ratings.length, average, score };
    })
    .sort((a, b) => b.score - a.score || b.count - a.count);
}

const notFound = () => HttpResponse.json({ detail: "Позиция трекера не найдена" }, { status: 404 });
const url = (path: string) => apiUrl(`/tracker${path}`);
const LIVELIB_BOOK = /livelib\.ru\/book\/(\d+)"[^>]*>([^<]+)</g;

/** Поддельный Tracker API; форматы ответов совпадают с services/tracker/main.py */
const diaryDisabled = () =>
  HttpResponse.json({ detail: "Дневник не подключён к трекеру" }, { status: 503 });

export const trackerHandlers = [
  http.get(url("/features"), () => HttpResponse.json({ diary: diaryConnected })),
  http.post(url("/items/:id/diary-entry"), ({ params }) => {
    const item = store.get(String(params.id));
    if (!diaryConnected) {
      return diaryDisabled();
    }
    if (!item) {
      return notFound();
    }
    if (item.status !== "completed") {
      return HttpResponse.json(
        { detail: "В дневник можно добавить только завершённое" },
        { status: 409 },
      );
    }
    const entryId = item.diary_entry_id ?? crypto.randomUUID();
    diaryEntries.add(entryId);
    store.set(item.id_, { ...item, diary_entry_id: entryId });
    return HttpResponse.json({ id: entryId }, { status: 201 });
  }),
  http.post(url("/diary-links/sync"), () => {
    if (!diaryConnected) {
      return diaryDisabled();
    }
    let cleared = 0;
    store.forEach((item) => {
      if (item.diary_entry_id && !diaryEntries.has(item.diary_entry_id)) {
        store.set(item.id_, { ...item, diary_entry_id: null });
        cleared += 1;
      }
    });
    return HttpResponse.json({ cleared });
  }),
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
    const body = (await request.json()) as Partial<MockItem> & Pick<MockItem, "title" | "kind">;
    const item = withStatusDates(mockItem(body), body);
    store.set(item.id_, item);
    return HttpResponse.json({ id: item.id_ }, { status: 201 });
  }),
  http.post(url("/items/bulk-delete"), async ({ request }) => {
    const ids = (await request.json()) as string[];
    return HttpResponse.json({ deleted: ids.filter((id) => store.delete(id)).length });
  }),
  http.patch(url("/items/:id"), async ({ params, request }) => {
    const item = store.get(String(params.id));
    if (!item) {
      return notFound();
    }
    const changes = (await request.json()) as Partial<MockItem>;
    const next = withStatusDates(
      { ...item, ...changes, updated_at: new Date().toISOString() },
      changes,
    );
    store.set(item.id_, next);
    return HttpResponse.json({ status: "ok" });
  }),
  http.post(url("/items/:id/images"), async ({ params, request }) => {
    const item = store.get(String(params.id));
    if (!item) {
      return notFound();
    }
    const form = await request.formData();
    const image = {
      ...mockImage(form.get("caption")?.toString() ?? null),
      position: item.images.length,
    };
    store.set(item.id_, { ...item, images: [...item.images, image] });
    return HttpResponse.json({ id: image.id_ }, { status: 201 });
  }),
  http.get(url("/images/:id/content"), () => new HttpResponse(null, { status: 404 })),
  http.delete(url("/images/:id"), ({ params }) => {
    const owner = trackerItems().find((item) =>
      item.images.some((image) => image.id_ === params.id),
    );
    if (!owner) {
      return HttpResponse.json({ detail: "Изображение не найдено" }, { status: 404 });
    }
    store.set(owner.id_, {
      ...owner,
      images: owner.images.filter((image) => image.id_ !== params.id),
    });
    return HttpResponse.json({ status: "ok" });
  }),
  http.post(url("/import/livelib"), async ({ request }) => {
    const file = (await request.formData()).get("file");
    // File из FormData перехватчика бывает из другого окружения, поэтому без instanceof
    const html = typeof file === "string" || file === null ? (file ?? "") : await file.text();
    const books = [...html.matchAll(LIVELIB_BOOK)];
    if (!books.length) {
      return HttpResponse.json({ detail: "В файле нет книг полки LiveLib" }, { status: 422 });
    }
    let createdBooks = 0;
    books.forEach(([, id, title]) => {
      if (imported.has(id ?? "")) {
        return;
      }
      imported.add(id ?? "");
      createdBooks += 1;
      const book = mockItem({
        kind: "book",
        title: title ?? "",
        status: "completed",
        imported: true,
      });
      store.set(book.id_, book);
    });
    return HttpResponse.json({ created: createdBooks, skipped: books.length - createdBooks });
  }),
  http.get(url("/creators/top"), ({ request }) => {
    const kinds = new URL(request.url).searchParams.getAll("kind");
    return HttpResponse.json(
      topCreators(trackerItems().filter((item) => !kinds.length || kinds.includes(item.kind))),
    );
  }),
];
