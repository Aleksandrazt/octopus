import { http, HttpResponse } from "msw";

import { CREATOR_LABELS } from "@/features/tracker/options";

import { placed } from "./ordering";
import {
  createDraftFromTracker,
  existingPublications,
  extendFromTracker,
  publicationItems,
  setSourceTypes,
} from "./publications";
import { apiUrl } from "./url";

type Kind = "movie" | "series" | "anime" | "cartoon" | "game" | "book" | "playlist" | "audiobook";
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

/** Файл позиции в формате ReadMedia из services/tracker/schema/media.py */
interface MockMedia {
  id_: string;
  kind: "video" | "document" | "audio";
  content_type: string;
  size: number;
  file_name: string;
  title: string | null;
  season: number | null;
  episode: number | null;
  part: number | null;
  duration: number | null;
  main_audio: number | null;
  default_subtitle: number | null;
  playback: "ready" | "preparing" | "failed";
  playback_error: string | null;
  created_at: string;
  audio_tracks: {
    index: number;
    codec: string | null;
    language: string | null;
    title: string | null;
    channels: number | null;
    default: boolean;
  }[];
  subtitle_tracks: {
    index: number;
    codec: string | null;
    language: string | null;
    title: string | null;
    default: boolean;
    forced: boolean;
    text: boolean;
  }[];
  content_url: string;
  stream_url: string;
  subtitles_url: string;
}

const MOCK_EPISODE = /s(\d{1,2})e(\d{1,4})/i;
/** «01_02.mp3» — глава и фрагмент; остальные разметки проверяют тесты сервиса */
const MOCK_CHAPTER = /^(\d{1,3})(?:_(\d{1,3}))?/;

function mockContentType(video: boolean, matroska: boolean): string {
  if (!video) {
    return "application/pdf";
  }
  return matroska ? "video/x-matroska" : "video/mp4";
}

/**
 * Файл, как его описал бы сервис: у MKV две озвучки и русские субтитры,
 * номер серии берётся из разметки S01E02
 */
export function mockMedia(fileName: string, size = 1024): MockMedia {
  const id = crypto.randomUUID();
  if (fileName.toLowerCase().endsWith(".mp3")) {
    return mockAudio(fileName, size);
  }
  const video = !fileName.toLowerCase().endsWith(".pdf");
  const matroska = fileName.toLowerCase().endsWith(".mkv");
  const match = MOCK_EPISODE.exec(fileName);
  const base = `/tracker/media/${id}`;
  return {
    id_: id,
    kind: video ? "video" : "document",
    content_type: mockContentType(video, matroska),
    size,
    file_name: fileName,
    title: null,
    season: match ? Number(match[1]) : null,
    episode: match ? Number(match[2]) : null,
    part: null,
    duration: video ? 2700 : null,
    main_audio: matroska ? 1 : null,
    default_subtitle: null,
    playback: "ready",
    playback_error: null,
    created_at: new Date(Date.UTC(2026, 0, 1)).toISOString(),
    audio_tracks: matroska
      ? [
          { index: 1, codec: "ac3", language: "rus", title: "Дубляж", channels: 6, default: true },
          { index: 2, codec: "aac", language: "eng", title: null, channels: 2, default: false },
        ]
      : [],
    subtitle_tracks: matroska
      ? [
          {
            index: 3,
            codec: "subrip",
            language: "rus",
            title: null,
            default: false,
            forced: false,
            text: true,
          },
        ]
      : [],
    content_url: `${base}/content`,
    stream_url: `${base}/stream`,
    subtitles_url: `${base}/subtitles`,
  };
}

/** Аудиофайл главы: номер берётся из начала имени */
function mockAudio(fileName: string, size: number): MockMedia {
  const [, chapter, part] = MOCK_CHAPTER.exec(fileName) ?? [];
  return {
    ...mockMedia("audio.pdf", size),
    kind: "audio",
    content_type: "audio/mpeg",
    file_name: fileName,
    episode: chapter ? Number(chapter) : null,
    part: part ? Number(part) : null,
    duration: 600,
  };
}

/** Позиция в формате ReadItem из services/tracker/schema/item.py */
interface MockItem {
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
  publication_id: string | null;
  imported: boolean;
  images: MockImage[];
  media: MockMedia[];
  last_listened_id: string | null;
  next_listen_id: string | null;
  quotes: MockQuote[];
  notes: MockNote[];
  passes: MockPass[];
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
    publication_id: null,
    imported: false,
    images: [],
    media: [],
    last_listened_id: null,
    next_listen_id: null,
    quotes: [],
    notes: [],
    passes: [],
    created_at: at,
    updated_at: at,
    ...fields,
  };
}

/** Поля позиции, которые при повторе уходят в историю, как PassFields в schema/item.py */
const PASS_FIELDS = [
  "status",
  "rating",
  "comment",
  "started_at",
  "finished_at",
  "season",
  "progress",
  "progress_total",
  "platform",
  "url",
  "recommended_by",
  "diary_entry_id",
  "publication_id",
] as const;

/** Прошлое прохождение в формате ReadPass */
export type MockPass = Pick<MockItem, (typeof PASS_FIELDS)[number]> & {
  id_: string;
  created_at: string;
};

/** Заметка позиции в формате ReadNote */
export interface MockNote {
  id_: string;
  text: string;
  created_at: string;
}

/** Цитата позиции в формате ReadQuote */
export interface MockQuote {
  id_: string;
  text: string;
  source: string | null;
  diary_entry_id: string | null;
  position: number;
  created_at: string;
}

/** Завершённый раз позиции: снимок её полей, как при «Начать заново» */
export function mockPass(item: MockItem): MockPass {
  return {
    ...(Object.fromEntries(PASS_FIELDS.map((field) => [field, item[field]])) as Pick<
      MockItem,
      (typeof PASS_FIELDS)[number]
    >),
    id_: crypto.randomUUID(),
    created_at: new Date(Date.UTC(2026, 0, 1) + item.passes.length * 60_000).toISOString(),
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
let publicationsConnected = true;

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
  { diary = true, publications = true }: { diary?: boolean; publications?: boolean } = {},
) {
  store.clear();
  imported.clear();
  diaryEntries.clear();
  diaryConnected = diary;
  publicationsConnected = publications;
  items.forEach((item) => {
    store.set(item.id_, item);
    [item.diary_entry_id, ...item.quotes.map((quote) => quote.diary_entry_id)]
      .filter((entryId) => entryId !== null)
      .forEach((entryId) => diaryEntries.add(entryId));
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
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

function filtered(request: Request): MockItem[] {
  const params = new URL(request.url).searchParams;
  const ids = params.getAll("ids");
  const kinds = params.getAll("kind");
  const statuses = params.getAll("status");
  const search = params.get("search")?.toLowerCase();
  const creator = params.get("creator");
  return trackerItems().filter(
    (item) =>
      (!ids.length || ids.includes(item.id_)) &&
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
/** Авторы без повторов, как отдаёт Tracker: частые первыми, затем по алфавиту */
function creatorsByCount(items: ReadonlyArray<MockItem>): string[] {
  const counts = new Map<string, number>();
  for (const { creator } of items) {
    if (creator) {
      counts.set(creator, (counts.get(creator) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b, "ru"))
    .map(([creator]) => creator);
}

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

const publicationsDisabled = () =>
  HttpResponse.json({ detail: "Публикации не подключены к трекеру" }, { status: 503 });

/** План заготовки: сведения о позиции и строки заметок, как fact_lines и draft_plan трекера */
function draftPlan(item: MockItem): string[] {
  const facts: ReadonlyArray<readonly [string, string | number | null]> = [
    [CREATOR_LABELS[item.kind], item.creator],
    ["Год", item.year],
    ["Жанры", item.genres.join(", ")],
    ["Платформа", item.platform],
    ["Оценка", item.rating !== null ? `${item.rating}/10` : null],
  ];
  const notes = (item.comment ?? "").split("\n").map((line) => line.trim());
  return [
    ...facts.filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`),
    ...notes.filter(Boolean),
  ];
}

function quoteOwner(quoteId: string): MockItem | undefined {
  return trackerItems().find((item) => item.quotes.some((quote) => quote.id_ === quoteId));
}

function noteOwner(noteId: string): MockItem | undefined {
  return trackerItems().find((item) => item.notes.some((note) => note.id_ === noteId));
}

function noteNotFound() {
  return HttpResponse.json({ detail: "Заметка не найдена" }, { status: 404 });
}

function mediaOwner(mediaId: string): MockItem | undefined {
  return trackerItems().find((item) => item.media.some((media) => media.id_ === mediaId));
}

/** Порядок сервиса: без номера первыми, затем по сезону и серии */
function sortMedia(media: MockMedia[]): MockMedia[] {
  const rank = (value: number | null) => value ?? -1;
  return [...media].sort(
    (a, b) =>
      rank(a.season) - rank(b.season) ||
      rank(a.episode) - rank(b.episode) ||
      rank(a.part) - rank(b.part),
  );
}

function quoteNotFound() {
  return HttpResponse.json({ detail: "Цитата не найдена" }, { status: 404 });
}

/** Новое в публикации и в позиции; кадры поддельного трекера различаются подписями, а не содержимым */
function newMaterials(publicationId: string) {
  const publication = publicationItems().find(({ id_ }) => id_ === publicationId);
  const [, itemId, passNumber = 0] = publication?.source_key?.split(":") ?? [];
  const item = trackerItems().find(({ id_ }) => id_ === itemId);
  if (!publication || !item) {
    return null;
  }
  const captions = new Set(item.images.map(({ caption }) => caption));
  const quotes = new Set(item.quotes.map(({ text }) => text));
  // Публикация о прошлом разе сравнивается с его мыслями и дополняет их
  const past = item.passes[Number(passNumber)];
  const known = new Set(draftPlan({ ...item, comment: past ? past.comment : item.comment }));
  const published = {
    captions: new Set(publication.illustrations.map(({ caption }) => caption)),
    quotes: new Set(publication.quotes.map(({ text }) => text)),
    plan: new Set(publication.plan.map(({ text }) => text)),
  };
  return {
    item,
    past,
    unpublished: {
      images: item.images.filter(({ caption }) => !published.captions.has(caption)),
      quotes: item.quotes.filter(({ text }) => !published.quotes.has(text)),
      notes: ((past ?? item).comment ?? "")
        .split("\n")
        .filter((line) => line && !published.plan.has(line)),
    },
    fresh: {
      images: publication.illustrations.filter(({ caption }) => !captions.has(caption)),
      quotes: publication.quotes.filter(({ text }) => !quotes.has(text)),
      notes: publication.plan.map(({ text }) => text).filter((text) => !known.has(text)),
    },
  };
}

export const trackerHandlers = [
  http.get(url("/features"), () =>
    HttpResponse.json({ diary: diaryConnected, publications: publicationsConnected }),
  ),
  http.post(url("/items/:id/publication-draft"), ({ params }) => {
    const item = store.get(String(params.id));
    if (!publicationsConnected) {
      return publicationsDisabled();
    }
    if (!item) {
      return notFound();
    }
    const publicationId = createDraftFromTracker({
      sourceKey: `tracker:${item.id_}`,
      sourceType: item.kind,
      title: item.title,
      plan: draftPlan(item),
      images: item.images,
      quotes: item.quotes,
    });
    store.set(item.id_, { ...item, publication_id: publicationId });
    return HttpResponse.json({ id: publicationId }, { status: 201 });
  }),
  ...(["materials", "item-materials"] as const).map((side) =>
    http.get(url(`/publications/:id/${side}`), ({ params }) => {
      const found = newMaterials(String(params.id));
      return found
        ? HttpResponse.json({
            item_id: found.item.id_,
            item_title: found.item.title,
            past_pass: found.past ? found.item.passes.indexOf(found.past) + 1 : null,
            ...(side === "materials" ? found.fresh : found.unpublished),
          })
        : notFound();
    }),
  ),
  http.post(url("/publications/:id/item-materials"), async ({ params, request }) => {
    const found = newMaterials(String(params.id));
    if (!found) {
      return notFound();
    }
    const chosen = (await request.json()) as Record<"images" | "quotes" | "notes", string[]>;
    const images = found.unpublished.images.filter(({ id_ }) => chosen.images.includes(id_));
    const quotes = found.unpublished.quotes.filter(({ id_ }) => chosen.quotes.includes(id_));
    const notes = found.unpublished.notes.filter((note) => chosen.notes.includes(note));
    extendFromTracker(String(params.id), { images, quotes, notes });
    return HttpResponse.json({
      images: images.length,
      quotes: quotes.length,
      notes: notes.length,
      rejected: 0,
    });
  }),
  http.post(url("/publications/:id/materials"), async ({ params, request }) => {
    const found = newMaterials(String(params.id));
    if (!found) {
      return notFound();
    }
    const { item, past, fresh } = found;
    const chosen = (await request.json()) as Record<"images" | "quotes" | "notes", string[]>;
    const images = fresh.images.filter(({ id_ }) => chosen.images.includes(id_));
    const quotes = fresh.quotes.filter(({ id_ }) => chosen.quotes.includes(id_));
    const notes = fresh.notes.filter((note) => chosen.notes.includes(note));
    const comment = [(past ?? item).comment, ...notes].filter(Boolean).join("\n") || null;
    store.set(item.id_, {
      ...item,
      comment: past ? item.comment : comment,
      passes: item.passes.map((record) => (record === past ? { ...record, comment } : record)),
      images: [
        ...item.images,
        ...images.map(({ caption }, index) => ({
          ...mockImage(caption),
          position: item.images.length + index,
        })),
      ],
      quotes: [
        ...item.quotes,
        ...quotes.map(({ text, source }, index) => ({
          id_: crypto.randomUUID(),
          text,
          source,
          diary_entry_id: null,
          position: item.quotes.length + index,
          created_at: item.updated_at,
        })),
      ],
    });
    return HttpResponse.json({
      images: images.length,
      quotes: quotes.length,
      notes: notes.length,
      rejected: 0,
    });
  }),
  http.post(url("/publication-links/sync"), () => {
    if (!publicationsConnected) {
      return publicationsDisabled();
    }
    const linked = trackerItems().flatMap((item) => item.publication_id ?? []);
    const alive = new Set(existingPublications(linked));
    let cleared = 0;
    store.forEach((item) => {
      if (item.publication_id && !alive.has(item.publication_id)) {
        store.set(item.id_, { ...item, publication_id: null });
        cleared += 1;
      }
    });
    const kinds = trackerItems().flatMap(({ publication_id, kind }) =>
      publication_id ? [[publication_id, kind] as const] : [],
    );
    return HttpResponse.json({ cleared, retyped: setSourceTypes(new Map(kinds)) });
  }),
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
    const alive = (entryId: string | null) => !entryId || diaryEntries.has(entryId);
    let cleared = 0;
    store.forEach((item) => {
      const quotes = item.quotes.map((quote) =>
        alive(quote.diary_entry_id) ? quote : { ...quote, diary_entry_id: null },
      );
      const goneQuotes = quotes.filter((quote, index) => quote !== item.quotes[index]).length;
      const goneItem = alive(item.diary_entry_id) ? 0 : 1;
      if (goneItem || goneQuotes) {
        store.set(item.id_, {
          ...item,
          diary_entry_id: goneItem ? null : item.diary_entry_id,
          quotes,
        });
        cleared += goneItem + goneQuotes;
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
  http.get(url("/items/:id"), ({ params }) => {
    const item = store.get(String(params.id));
    return item ? HttpResponse.json(item) : notFound();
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
    return HttpResponse.json({ id: image.id_, duplicate: false }, { status: 201 });
  }),
  http.post(url("/items/:id/media"), async ({ params, request }) => {
    const item = store.get(String(params.id));
    if (!item) {
      return notFound();
    }
    const name = new URL(request.url).searchParams.get("name") ?? "file";
    const size = (await request.arrayBuffer()).byteLength;
    const existing = item.media.find((media) => media.file_name === name && media.size === size);
    if (existing) {
      return HttpResponse.json({ ...existing, duplicate: true });
    }
    const media = mockMedia(name, size);
    store.set(item.id_, { ...item, media: sortMedia([...item.media, media]) });
    return HttpResponse.json({ ...media, duplicate: false }, { status: 201 });
  }),
  http.patch(url("/media/:id"), async ({ params, request }) => {
    const owner = mediaOwner(String(params.id));
    if (!owner) {
      return HttpResponse.json({ detail: "Файл не найден" }, { status: 404 });
    }
    const changes = (await request.json()) as Partial<MockMedia>;
    const media = owner.media.map((entry) =>
      entry.id_ === params.id ? { ...entry, ...changes } : entry,
    );
    store.set(owner.id_, { ...owner, media: sortMedia(media) });
    return HttpResponse.json(media.find((entry) => entry.id_ === params.id));
  }),
  http.post(url("/media/:id/listened"), ({ params }) => {
    const owner = mediaOwner(String(params.id));
    if (!owner) {
      return HttpResponse.json({ detail: "Файл не найден" }, { status: 404 });
    }
    const index = owner.media.findIndex((media) => media.id_ === params.id);
    store.set(owner.id_, {
      ...owner,
      status: owner.status === "planned" ? "in_progress" : owner.status,
      progress: owner.media[index]?.episode ?? null,
      last_listened_id: String(params.id),
      next_listen_id: owner.media[index + 1]?.id_ ?? null,
    });
    return HttpResponse.json({ status: "ok" });
  }),
  http.delete(url("/media/:id"), ({ params }) => {
    const owner = mediaOwner(String(params.id));
    if (!owner) {
      return HttpResponse.json({ detail: "Файл не найден" }, { status: 404 });
    }
    store.set(owner.id_, {
      ...owner,
      media: owner.media.filter((media) => media.id_ !== params.id),
    });
    return HttpResponse.json({ status: "ok" });
  }),
  http.post(url("/items/:id/quotes"), async ({ params, request }) => {
    const item = store.get(String(params.id));
    if (!item) {
      return notFound();
    }
    const body = (await request.json()) as { text: string; source?: string | null };
    const quote: MockQuote = {
      id_: crypto.randomUUID(),
      text: body.text.trim(),
      source: body.source?.trim() || null,
      diary_entry_id: null,
      position: item.quotes.length,
      created_at: new Date(Date.UTC(2026, 0, 1)).toISOString(),
    };
    store.set(item.id_, { ...item, quotes: [...item.quotes, quote] });
    return HttpResponse.json({ id: quote.id_ }, { status: 201 });
  }),
  http.patch(url("/quotes/:id"), async ({ params, request }) => {
    const owner = quoteOwner(String(params.id));
    if (!owner) {
      return quoteNotFound();
    }
    const changes = (await request.json()) as Partial<Pick<MockQuote, "text" | "source">>;
    store.set(owner.id_, {
      ...owner,
      quotes: owner.quotes.map((quote) =>
        quote.id_ === params.id ? { ...quote, ...changes } : quote,
      ),
    });
    return HttpResponse.json({ status: "ok" });
  }),
  http.post(url("/quotes/:id/diary-entry"), ({ params }) => {
    if (!diaryConnected) {
      return diaryDisabled();
    }
    const owner = quoteOwner(String(params.id));
    const quote = owner?.quotes.find((candidate) => candidate.id_ === params.id);
    if (!owner || !quote) {
      return quoteNotFound();
    }
    const entryId = quote.diary_entry_id ?? crypto.randomUUID();
    diaryEntries.add(entryId);
    store.set(owner.id_, {
      ...owner,
      quotes: owner.quotes.map((candidate) =>
        candidate.id_ === quote.id_ ? { ...candidate, diary_entry_id: entryId } : candidate,
      ),
    });
    return HttpResponse.json({ id: entryId }, { status: 201 });
  }),
  http.delete(url("/quotes/:id"), ({ params }) => {
    const owner = quoteOwner(String(params.id));
    if (!owner) {
      return quoteNotFound();
    }
    store.set(owner.id_, {
      ...owner,
      quotes: owner.quotes.filter((quote) => quote.id_ !== params.id),
    });
    return HttpResponse.json({ status: "ok" });
  }),
  http.post(url("/items/:id/notes"), async ({ params, request }) => {
    const item = store.get(String(params.id));
    if (!item) {
      return notFound();
    }
    const { text } = (await request.json()) as { text: string };
    const note: MockNote = {
      id_: crypto.randomUUID(),
      text: text.trim(),
      created_at: new Date().toISOString(),
    };
    store.set(item.id_, { ...item, notes: [...item.notes, note] });
    return HttpResponse.json({ id: note.id_ }, { status: 201 });
  }),
  http.patch(url("/notes/:id"), async ({ params, request }) => {
    const owner = noteOwner(String(params.id));
    if (!owner) {
      return noteNotFound();
    }
    const { text } = (await request.json()) as { text: string };
    store.set(owner.id_, {
      ...owner,
      notes: owner.notes.map((note) => (note.id_ === params.id ? { ...note, text } : note)),
    });
    return HttpResponse.json({ status: "ok" });
  }),
  http.delete(url("/notes/:id"), ({ params }) => {
    const owner = noteOwner(String(params.id));
    if (!owner) {
      return noteNotFound();
    }
    store.set(owner.id_, {
      ...owner,
      notes: owner.notes.filter((note) => note.id_ !== params.id),
    });
    return HttpResponse.json({ status: "ok" });
  }),
  // Тот же повтор, что в pass_service.py: прошлый раз уходит в историю, позиция — в процесс
  http.post(url("/items/:id/restart"), ({ params }) => {
    const item = store.get(String(params.id));
    if (!item) {
      return notFound();
    }
    if (item.status !== "completed" && item.status !== "dropped") {
      return HttpResponse.json(
        { detail: "Начать заново можно только завершённое или брошенное" },
        { status: 409 },
      );
    }
    const record = mockPass(item);
    store.set(item.id_, {
      ...item,
      status: "in_progress",
      started_at: MOCK_TODAY,
      finished_at: null,
      season: null,
      progress: null,
      comment: null,
      diary_entry_id: null,
      publication_id: null,
      passes: [...item.passes, record],
    });
    return HttpResponse.json({ id: record.id_ }, { status: 201 });
  }),
  http.get(url("/images/:id/content"), () => new HttpResponse(null, { status: 404 })),
  http.patch(url("/images/:id"), async ({ params, request }) => {
    const owner = trackerItems().find((item) =>
      item.images.some((image) => image.id_ === params.id),
    );
    const image = owner?.images.find((item) => item.id_ === params.id);
    if (!owner || !image) {
      return HttpResponse.json({ detail: "Изображение не найдено" }, { status: 404 });
    }
    const body = (await request.json()) as { position?: number; caption?: string | null };
    const updated = { ...image, ...(body.caption === undefined ? {} : { caption: body.caption }) };
    const others = owner.images.map((item) => (item === image ? updated : item));
    store.set(owner.id_, {
      ...owner,
      images: placed(others, updated, body.position ?? image.position),
    });
    return HttpResponse.json({ status: "ok" });
  }),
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
  http.get(url("/creators"), ({ request }) => {
    const kinds = new URL(request.url).searchParams.getAll("kind");
    return HttpResponse.json(
      creatorsByCount(trackerItems().filter((item) => !kinds.length || kinds.includes(item.kind))),
    );
  }),
  http.get(url("/creators/top"), ({ request }) => {
    const kinds = new URL(request.url).searchParams.getAll("kind");
    return HttpResponse.json(
      topCreators(trackerItems().filter((item) => !kinds.length || kinds.includes(item.kind))),
    );
  }),
];
