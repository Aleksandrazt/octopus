import { http, HttpResponse } from "msw";

import { placed } from "./ordering";
import { apiUrl } from "./url";

type Status = "draft" | "in_progress" | "published";

/** Иллюстрация в формате ReadIllustration из services/publications/schema/publication.py */
interface MockIllustration {
  id_: string;
  content_type: string;
  size: number;
  caption: string | null;
  position: number;
  created_at: string;
  content_url: string;
  source_key?: string | null;
}

export interface MockQuote {
  id_: string;
  text: string;
  source: string | null;
  position: number;
  created_at: string;
}

/** Публикация в формате ReadPublication */
interface MockPublication {
  id_: string;
  title: string | null;
  text: string;
  plan: { text: string; done: boolean }[];
  status: Status;
  kind: "post" | "fiction";
  post_url: string | null;
  published_at: string | null;
  diary_entry_id: string | null;
  source_key: string | null;
  source_type: string | null;
  tags: string[];
  illustrations: MockIllustration[];
  quotes: MockQuote[];
  created_at: string;
  updated_at: string;
}

interface MockVersion {
  id_: string;
  publication_id: string;
  text: string;
  source: "author" | "proofreading";
  created_at: string;
}

let clock = 0;
function nextTimestamp(): string {
  return new Date(Date.UTC(2026, 11, 1) + (clock += 1) * 60_000).toISOString();
}

export function mockPublication(fields: Partial<MockPublication> = {}): MockPublication {
  const at = nextTimestamp();
  return {
    id_: crypto.randomUUID(),
    title: null,
    text: "",
    plan: [],
    status: "draft",
    kind: "post",
    post_url: null,
    published_at: null,
    diary_entry_id: null,
    source_key: null,
    source_type: null,
    tags: [],
    illustrations: [],
    quotes: [],
    created_at: at,
    updated_at: at,
    ...fields,
  };
}

export function mockIllustration(caption: string | null = null, position = 0): MockIllustration {
  const id = crypto.randomUUID();
  return {
    id_: id,
    content_type: "image/png",
    size: 10,
    caption,
    position,
    created_at: nextTimestamp(),
    content_url: `/publications/illustrations/${id}/content`,
  };
}

const store = new Map<string, MockPublication>();
const versions: MockVersion[] = [];
const diaryEntries = new Set<string>();
let diaryConnected = true;

function demoPublications(): MockPublication[] {
  return [
    mockPublication({
      title: "Сталкер",
      text: "<p>Привет! Пересмотрела осенью и снова провалилась в Зону.</p>",
      plan: [
        { text: "Режиссёр: Андрей Тарковский", done: false },
        { text: "Год: 1979", done: false },
        { text: "Оценка: 10/10", done: true },
        { text: "Почему осенью смотрится иначе", done: false },
      ],
      source_key: "tracker:demo",
      source_type: "movie",
      tags: ["кино", "рецензия"],
      quotes: [
        {
          id_: crypto.randomUUID(),
          text: "Пусть исполнится то, что задумано",
          source: "Сталкер",
          position: 0,
          created_at: nextTimestamp(),
        },
      ],
    }),
    mockPublication({
      title: "Итоги года",
      text: "<p>Черновик списка лучшего.</p>",
      status: "in_progress",
      tags: ["итоги"],
    }),
    mockPublication({
      title: "Тихий Дон",
      text: "<p>Дочитала.</p>",
      status: "published",
      post_url: "https://t.me/channel/42",
      published_at: "2026-12-01T10:00:00Z",
      diary_entry_id: crypto.randomUUID(),
    }),
    mockPublication({
      title: "Маяк",
      text: "<p>Смотритель зажигал огонь и ждал корабль, который не приходил.</p>",
      kind: "fiction",
    }),
  ];
}

export function resetPublications(
  items: ReadonlyArray<MockPublication> = demoPublications(),
  { diary = true }: { diary?: boolean } = {},
) {
  store.clear();
  versions.length = 0;
  diaryEntries.clear();
  diaryConnected = diary;
  items.forEach((item) => {
    store.set(item.id_, item);
    if (item.diary_entry_id) {
      diaryEntries.add(item.diary_entry_id);
    }
  });
}

resetPublications();

export function publicationItems(): MockPublication[] {
  return [...store.values()];
}

export function mockVersions(): MockVersion[] {
  return [...versions];
}

/** Есть ли ещё публикации: так трекер сверяет ссылки на заготовки */
export function existingPublications(ids: ReadonlyArray<string>): string[] {
  return ids.filter((id) => store.has(id));
}

interface TrackerDraft {
  readonly sourceKey: string;
  readonly sourceType: string;
  readonly title: string;
  readonly plan: ReadonlyArray<string>;
  readonly images: ReadonlyArray<{ readonly caption: string | null }>;
  readonly quotes: ReadonlyArray<{ readonly text: string; readonly source: string | null }>;
}

/** Заготовка из трекера: повтор с тем же ключом возвращает ту же публикацию */
export function createDraftFromTracker({
  sourceKey,
  sourceType,
  title,
  plan,
  images,
  quotes,
}: TrackerDraft): string {
  const existing = publicationItems().find((item) => item.source_key === sourceKey);
  if (existing) {
    return existing.id_;
  }
  const publication = mockPublication({
    title,
    plan: plan.map((point) => ({ text: point, done: false })),
    source_key: sourceKey,
    source_type: sourceType,
    illustrations: images.map((image, index) => mockIllustration(image.caption, index)),
    quotes: quotes.map((quote, position) => ({
      id_: crypto.randomUUID(),
      text: quote.text,
      source: quote.source,
      position,
      created_at: nextTimestamp(),
    })),
  });
  store.set(publication.id_, publication);
  return publication.id_;
}

/** Записать типы источников, не меняя время изменения; вернуть число изменённых публикаций */
export function setSourceTypes(types: ReadonlyMap<string, string>): number {
  const changed = publicationItems().filter(
    ({ id_, source_type }) => types.has(id_) && types.get(id_) !== source_type,
  );
  changed.forEach((item) =>
    store.set(item.id_, { ...item, source_type: types.get(item.id_) ?? null }),
  );
  return changed.length;
}

interface TrackerAddition {
  readonly images: ReadonlyArray<{ readonly caption: string | null }>;
  readonly quotes: ReadonlyArray<{ readonly text: string; readonly source: string | null }>;
  readonly notes: ReadonlyArray<string>;
}

/** Дополнить публикацию материалами позиции: они идут в конец */
export function extendFromTracker(id: string, { images, quotes, notes }: TrackerAddition) {
  const publication = store.get(id);
  if (!publication) {
    return;
  }
  const { illustrations } = publication;
  touch(publication, {
    plan: [...publication.plan, ...notes.map((text) => ({ text, done: false }))],
    illustrations: [
      ...illustrations,
      ...images.map(({ caption }, index) =>
        mockIllustration(caption, illustrations.length + index),
      ),
    ],
    quotes: [
      ...publication.quotes,
      ...quotes.map(({ text, source }, index) => ({
        id_: crypto.randomUUID(),
        text,
        source,
        position: publication.quotes.length + index,
        created_at: nextTimestamp(),
      })),
    ],
  });
}

function touch(publication: MockPublication, changes: Partial<MockPublication>) {
  const next = { ...publication, ...changes, updated_at: nextTimestamp() };
  store.set(publication.id_, next);
  return next;
}

function addVersion(publication: MockPublication, source: MockVersion["source"]): MockVersion {
  const version: MockVersion = {
    id_: crypto.randomUUID(),
    publication_id: publication.id_,
    text: publication.text,
    source,
    created_at: nextTimestamp(),
  };
  versions.unshift(version);
  return version;
}

/** Снимок авторского текста, если он отличается от последней версии */
function snapshot(publication: MockPublication): MockVersion {
  const latest = versions.find((version) => version.publication_id === publication.id_);
  return latest && latest.text === publication.text ? latest : addVersion(publication, "author");
}

const notFound = () => HttpResponse.json({ detail: "Публикация не найдена" }, { status: 404 });
const ok = () => HttpResponse.json({ status: "ok" });
const created = (id: string) => HttpResponse.json({ id }, { status: 201 });
const url = (path: string) => apiUrl(`/publications${path}`);

function findIllustration(id: string) {
  const owner = publicationItems().find((item) =>
    item.illustrations.some((illustration) => illustration.id_ === id),
  );
  return owner ? { owner } : null;
}

function findQuote(id: string) {
  return publicationItems().find((item) => item.quotes.some((quote) => quote.id_ === id));
}

/** Отбор по источнику, как SOURCE_CONDITIONS в services/publications/db/repository.py */
const SOURCE_MATCHES: Readonly<Record<string, (sourceKey: string | null) => boolean>> = {
  tracker: (sourceKey) => Boolean(sourceKey?.startsWith("tracker:")),
  notes: (sourceKey) => Boolean(sourceKey?.startsWith("notes:")),
  none: (sourceKey) => sourceKey === null,
};

/** Имена с числом публикаций: частые первыми, при равенстве по алфавиту */
function usage(
  namesOf: (item: MockPublication) => ReadonlyArray<string>,
): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  publicationItems().forEach((item) =>
    namesOf(item).forEach((name) => counts.set(name, (counts.get(name) ?? 0) + 1)),
  );
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

const byPosition = <T extends { position: number }>(items: T[]) =>
  [...items].sort((a, b) => a.position - b.position);

/** Поддельный Publications API; форматы ответов совпадают с services/publications/main.py */
export const publicationsHandlers = [
  http.get(url("/features"), () => HttpResponse.json({ diary: diaryConnected })),
  http.get(url("/tags"), () => HttpResponse.json(usage(({ tags }) => tags))),
  http.get(url("/source-types"), () =>
    HttpResponse.json(usage(({ source_type }) => (source_type ? [source_type] : []))),
  ),
  http.get(url(""), ({ request }) => {
    const search = new URL(request.url).searchParams;
    const statuses = search.getAll("status");
    const kind = search.get("kind");
    const source = search.get("source");
    const sourceType = search.get("source_type");
    const tag = search.get("tag");
    const sourceMatches = source ? SOURCE_MATCHES[source] : undefined;
    const items = publicationItems()
      .filter((item) => !statuses.length || statuses.includes(item.status))
      .filter((item) => !kind || item.kind === kind)
      .filter((item) => !sourceMatches || sourceMatches(item.source_key))
      .filter((item) => !sourceType || item.source_type === sourceType)
      .filter((item) => !tag || item.tags.includes(tag))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return HttpResponse.json({ items, next_cursor: null });
  }),
  http.post(url(""), async ({ request }) => {
    const body = (await request.json()) as Partial<MockPublication>;
    const existing = body.source_key
      ? publicationItems().find((item) => item.source_key === body.source_key)
      : undefined;
    if (existing) {
      return created(existing.id_);
    }
    const publication = mockPublication({
      title: body.title ?? null,
      text: body.text ?? "",
      plan: (body.plan ?? []).map((point) => ({ text: point.text, done: point.done ?? false })),
      kind: body.kind ?? "post",
      source_key: body.source_key ?? null,
      source_type: body.source_type ?? null,
      tags: body.tags ?? [],
    });
    store.set(publication.id_, publication);
    return created(publication.id_);
  }),
  http.post(url("/bulk-delete"), async ({ request }) => {
    const ids = (await request.json()) as string[];
    return HttpResponse.json({ deleted: ids.filter((id) => store.delete(id)).length });
  }),
  http.post(url("/existing"), async ({ request }) =>
    HttpResponse.json(existingPublications((await request.json()) as string[])),
  ),
  http.post(url("/diary-links/sync"), () => {
    let cleared = 0;
    store.forEach((item) => {
      if (item.diary_entry_id && !diaryEntries.has(item.diary_entry_id)) {
        store.set(item.id_, { ...item, diary_entry_id: null });
        cleared += 1;
      }
    });
    return HttpResponse.json({ cleared });
  }),
  http.get(url("/illustrations/:id/content"), () => new HttpResponse(null, { status: 404 })),
  http.patch(url("/illustrations/:id"), async ({ params, request }) => {
    const found = findIllustration(String(params.id));
    if (!found) {
      return HttpResponse.json({ detail: "Иллюстрация не найдена" }, { status: 404 });
    }
    const { position, ...changes } = (await request.json()) as Partial<MockIllustration>;
    const current = found.owner.illustrations.find((it) => it.id_ === params.id);
    const updated = current ? { ...current, ...changes } : undefined;
    const others = found.owner.illustrations.map((it) =>
      it === current && updated ? updated : it,
    );
    touch(found.owner, {
      illustrations: updated
        ? placed(byPosition(others), updated, position ?? updated.position)
        : others,
    });
    return ok();
  }),
  http.delete(url("/illustrations/:id"), ({ params }) => {
    const found = findIllustration(String(params.id));
    if (!found) {
      return HttpResponse.json({ detail: "Иллюстрация не найдена" }, { status: 404 });
    }
    touch(found.owner, {
      illustrations: found.owner.illustrations.filter((it) => it.id_ !== params.id),
    });
    return ok();
  }),
  http.patch(url("/quotes/:id"), async ({ params, request }) => {
    const owner = findQuote(String(params.id));
    if (!owner) {
      return HttpResponse.json({ detail: "Цитата не найдена" }, { status: 404 });
    }
    const changes = (await request.json()) as Partial<MockQuote>;
    touch(owner, {
      quotes: byPosition(
        owner.quotes.map((quote) => (quote.id_ === params.id ? { ...quote, ...changes } : quote)),
      ),
    });
    return ok();
  }),
  http.delete(url("/quotes/:id"), ({ params }) => {
    const owner = findQuote(String(params.id));
    if (!owner) {
      return HttpResponse.json({ detail: "Цитата не найдена" }, { status: 404 });
    }
    touch(owner, { quotes: owner.quotes.filter((quote) => quote.id_ !== params.id) });
    return ok();
  }),
  http.post(url("/versions/:id/restore"), ({ params }) => {
    const version = versions.find((item) => item.id_ === params.id);
    const publication = version && store.get(version.publication_id);
    if (!version || !publication) {
      return HttpResponse.json({ detail: "Версия не найдена" }, { status: 404 });
    }
    snapshot(publication);
    touch(publication, { text: version.text });
    return ok();
  }),
  http.get(url("/:id"), ({ params }) => {
    const publication = store.get(String(params.id));
    return publication ? HttpResponse.json(publication) : notFound();
  }),
  http.patch(url("/:id"), async ({ params, request }) => {
    const publication = store.get(String(params.id));
    if (!publication) {
      return notFound();
    }
    const changes = (await request.json()) as Partial<MockPublication>;
    if (changes.status === "published") {
      return HttpResponse.json({ detail: "Выложить можно только через /publish" }, { status: 422 });
    }
    touch(publication, changes);
    return ok();
  }),
  http.post(url("/:id/publish"), async ({ params, request }) => {
    const publication = store.get(String(params.id));
    if (!publication) {
      return notFound();
    }
    const body = (await request.json()) as { post_url?: string | null; published_on?: string };
    const entryId = diaryConnected ? (publication.diary_entry_id ?? crypto.randomUUID()) : null;
    if (entryId) {
      diaryEntries.add(entryId);
    }
    touch(publication, {
      status: "published",
      post_url: body.post_url ?? null,
      published_at: `${body.published_on ?? "2026-12-15"}T12:00:00Z`,
      diary_entry_id: entryId,
    });
    return HttpResponse.json({
      diary_entry_id: entryId,
      diary_error: diaryConnected ? null : "Дневник не подключён",
    });
  }),
  http.post(url("/:id/diary-entry"), ({ params }) => {
    const publication = store.get(String(params.id));
    if (!publication) {
      return notFound();
    }
    if (!diaryConnected) {
      return HttpResponse.json({ detail: "Дневник не подключён" }, { status: 503 });
    }
    if (publication.status !== "published") {
      return HttpResponse.json(
        { detail: "В дневник можно добавить только выложенный пост" },
        { status: 409 },
      );
    }
    const entryId = publication.diary_entry_id ?? crypto.randomUUID();
    diaryEntries.add(entryId);
    touch(publication, { diary_entry_id: entryId });
    return created(entryId);
  }),
  http.post(url("/:id/illustrations"), async ({ params, request }) => {
    const publication = store.get(String(params.id));
    if (!publication) {
      return notFound();
    }
    const form = await request.formData();
    const sourceKey = form.get("source_key")?.toString() ?? null;
    const existing = sourceKey
      ? publication.illustrations.find((it) => it.source_key === sourceKey)
      : undefined;
    if (existing) {
      return created(existing.id_);
    }
    const position = Math.max(-1, ...publication.illustrations.map((it) => it.position)) + 1;
    const illustration = {
      ...mockIllustration(form.get("caption")?.toString() ?? null, position),
      source_key: sourceKey,
    };
    touch(publication, { illustrations: [...publication.illustrations, illustration] });
    return created(illustration.id_);
  }),
  http.post(url("/:id/quotes"), async ({ params, request }) => {
    const publication = store.get(String(params.id));
    if (!publication) {
      return notFound();
    }
    const body = (await request.json()) as { text: string; source?: string | null };
    const quote: MockQuote = {
      id_: crypto.randomUUID(),
      text: body.text,
      source: body.source ?? null,
      position: publication.quotes.length,
      created_at: nextTimestamp(),
    };
    touch(publication, { quotes: [...publication.quotes, quote] });
    return created(quote.id_);
  }),
  http.get(url("/:id/versions"), ({ params }) => {
    if (!store.has(String(params.id))) {
      return notFound();
    }
    return HttpResponse.json({
      items: versions.filter((version) => version.publication_id === params.id),
    });
  }),
  http.post(url("/:id/versions"), ({ params }) => {
    const publication = store.get(String(params.id));
    return publication ? created(snapshot(publication).id_) : notFound();
  }),
];
