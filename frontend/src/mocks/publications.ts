import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

type Status = "draft" | "in_progress" | "published";
type Provider = "openai" | "deepseek";
type ReviewKind = "proofreading" | "reading";

/** Иллюстрация в формате ReadIllustration из services/publications/schema/publication.py */
export interface MockIllustration {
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
export interface MockPublication {
  id_: string;
  title: string | null;
  text: string;
  plan: { text: string; done: boolean }[];
  status: Status;
  post_url: string | null;
  published_at: string | null;
  diary_entry_id: string | null;
  source_key: string | null;
  illustrations: MockIllustration[];
  quotes: MockQuote[];
  created_at: string;
  updated_at: string;
}

export interface MockVersion {
  id_: string;
  publication_id: string;
  text: string;
  source: "author" | "proofreading";
  provider: Provider | null;
  created_at: string;
}

export interface MockReview {
  id_: string;
  publication_id: string;
  provider: Provider;
  kind: ReviewKind;
  source_text: string;
  result: string;
  notes: string | null;
  created_at: string;
}

/** Что «агент» возвращает в моках: вычитка правит опечатку, рецензия — короткий отклик */
export const MOCK_PROOFREAD_NOTES = "Проверь год выхода: в тексте 1997, в трекере 1979.";
export const MOCK_READING = "Текст держится на контрасте спокойного тона и тревоги финала.";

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
    post_url: null,
    published_at: null,
    diary_entry_id: null,
    source_key: null,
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
const reviews: MockReview[] = [];
const diaryEntries = new Set<string>();
const configured: Record<Provider, boolean> = { openai: false, deepseek: true };
let diaryConnected = true;

/** Простейшая «вычитка»: исправляет типичную опечатку, чтобы правку было видно */
function proofread(text: string): string {
  return text.replaceAll("превет", "привет").replaceAll("Превет", "Привет");
}

function demoPublications(): MockPublication[] {
  return [
    mockPublication({
      title: "Сталкер",
      text: "<p>Превет! Пересмотрела осенью и снова провалилась в Зону.</p>",
      plan: [
        { text: "Режиссёр: Андрей Тарковский", done: false },
        { text: "Год: 1979", done: false },
        { text: "Оценка: 10/10", done: true },
        { text: "Почему осенью смотрится иначе", done: false },
      ],
      source_key: "tracker:demo",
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
    }),
    mockPublication({
      title: "Тихий Дон",
      text: "<p>Дочитала.</p>",
      status: "published",
      post_url: "https://t.me/channel/42",
      published_at: "2026-12-01T10:00:00Z",
      diary_entry_id: crypto.randomUUID(),
    }),
  ];
}

export function resetPublications(
  items: ReadonlyArray<MockPublication> = demoPublications(),
  {
    diary = true,
    providers = { openai: false, deepseek: true },
  }: { diary?: boolean; providers?: Record<Provider, boolean> } = {},
) {
  store.clear();
  versions.length = 0;
  reviews.length = 0;
  diaryEntries.clear();
  diaryConnected = diary;
  Object.assign(configured, providers);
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

/** Удалить публикацию, как будто её стёрли в разделе «Публикации» */
export function deleteMockPublication(id: string) {
  store.delete(id);
}

/** Есть ли ещё публикации: так трекер сверяет ссылки на заготовки */
export function existingPublications(ids: ReadonlyArray<string>): string[] {
  return ids.filter((id) => store.has(id));
}

export interface TrackerDraft {
  readonly sourceKey: string;
  readonly title: string;
  readonly plan: ReadonlyArray<string>;
  readonly images: ReadonlyArray<{ readonly caption: string | null }>;
  readonly quotes: ReadonlyArray<{ readonly text: string; readonly source: string | null }>;
}

/** Заготовка из трекера: повтор с тем же ключом возвращает ту же публикацию */
export function createDraftFromTracker({
  sourceKey,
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

function touch(publication: MockPublication, changes: Partial<MockPublication>) {
  const next = { ...publication, ...changes, updated_at: nextTimestamp() };
  store.set(publication.id_, next);
  return next;
}

function addVersion(
  publication: MockPublication,
  source: MockVersion["source"],
  provider: Provider | null = null,
): MockVersion {
  const version: MockVersion = {
    id_: crypto.randomUUID(),
    publication_id: publication.id_,
    text: publication.text,
    source,
    provider,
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

const byPosition = <T extends { position: number }>(items: T[]) =>
  [...items].sort((a, b) => a.position - b.position);

/** Поддельный Publications API; форматы ответов совпадают с services/publications/main.py */
export const publicationsHandlers = [
  http.get(url("/features"), () => HttpResponse.json({ diary: diaryConnected })),
  http.get(url("/ai-providers"), () =>
    HttpResponse.json({
      items: [
        { provider: "openai", name: "ChatGPT", configured: configured.openai },
        { provider: "deepseek", name: "DeepSeek", configured: configured.deepseek },
      ],
    }),
  ),
  http.get(url(""), ({ request }) => {
    const statuses = new URL(request.url).searchParams.getAll("status");
    const items = publicationItems()
      .filter((item) => !statuses.length || statuses.includes(item.status))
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
      source_key: body.source_key ?? null,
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
    const changes = (await request.json()) as Partial<MockIllustration>;
    touch(found.owner, {
      illustrations: byPosition(
        found.owner.illustrations.map((it) => (it.id_ === params.id ? { ...it, ...changes } : it)),
      ),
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
    if (publication.illustrations.length >= 10) {
      return HttpResponse.json({ detail: "Не больше 10 картинок" }, { status: 409 });
    }
    const form = await request.formData();
    const position = Math.max(-1, ...publication.illustrations.map((it) => it.position)) + 1;
    const illustration = mockIllustration(form.get("caption")?.toString() ?? null, position);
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
  http.get(url("/:id/reviews"), ({ params }) => {
    if (!store.has(String(params.id))) {
      return notFound();
    }
    return HttpResponse.json({
      items: reviews.filter((review) => review.publication_id === params.id),
    });
  }),
  http.post(url("/:id/reviews"), async ({ params, request }) => {
    const publication = store.get(String(params.id));
    if (!publication) {
      return notFound();
    }
    const { provider, kind } = (await request.json()) as { provider: Provider; kind: ReviewKind };
    if (!configured[provider]) {
      return HttpResponse.json({ detail: `Для ${provider} не настроен ключ` }, { status: 503 });
    }
    const review: MockReview = {
      id_: crypto.randomUUID(),
      publication_id: publication.id_,
      provider,
      kind,
      source_text: publication.text,
      result: kind === "proofreading" ? proofread(publication.text) : MOCK_READING,
      notes: kind === "proofreading" ? MOCK_PROOFREAD_NOTES : null,
      created_at: nextTimestamp(),
    };
    if (kind === "proofreading") {
      snapshot(publication);
      const corrected = touch(publication, { text: review.result });
      addVersion(corrected, "proofreading", provider);
    }
    reviews.unshift(review);
    return HttpResponse.json(review, { status: 201 });
  }),
];
