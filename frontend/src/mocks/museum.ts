import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

type Kind = "painting" | "photo" | "drawing" | "sculpture" | "other";

/** Изображение в формате ReadImage из services/museum/schema/work.py */
export interface MockImage {
  id_: string;
  content_type: string;
  size: number;
  position: number;
  caption: string | null;
}

/** Работа в формате ReadWork из services/museum/schema/work.py */
export interface MockWork {
  id_: string;
  title: string;
  author: string | null;
  kind: Kind;
  era: string | null;
  century: number | null;
  seen_at: string | null;
  seen_on: string | null;
  notes: string;
  tags: string[];
  images: MockImage[];
  hall_ids: string[];
  created_at: string;
  updated_at: string;
}

/** Зал с развеской: работы по порядку и подписи этого зала */
export interface MockHall {
  id_: string;
  title: string;
  description: string;
  cover_work_id: string | null;
  position: number;
  created_at: string;
  exhibits: { work_id: string; caption: string | null }[];
}

let created = 0;

function nextTime(): string {
  return new Date(Date.UTC(2026, 0, 1) + (created += 1) * 60_000).toISOString();
}

/** Век по году, как services/museum/era.py, упрощённо: только четырёхзначный год */
function centuryOf(era: string | null): number | null {
  const year = era?.match(/\d{3,4}/)?.[0];
  return year ? Math.floor((Number(year) - 1) / 100) + 1 : null;
}

export function mockImage(fields: Partial<MockImage> = {}): MockImage {
  return {
    id_: crypto.randomUUID(),
    content_type: "image/png",
    size: 100,
    position: 0,
    caption: null,
    ...fields,
  };
}

export function mockWork(fields: Partial<MockWork> & Pick<MockWork, "title">): MockWork {
  const at = nextTime();
  return {
    id_: crypto.randomUUID(),
    author: null,
    kind: "painting",
    era: null,
    century: centuryOf(fields.era ?? null),
    seen_at: null,
    seen_on: null,
    notes: "",
    tags: [],
    images: [],
    hall_ids: [],
    created_at: at,
    updated_at: at,
    ...fields,
  };
}

export function mockHall(fields: Partial<MockHall> & Pick<MockHall, "title">): MockHall {
  return {
    id_: crypto.randomUUID(),
    description: "",
    cover_work_id: null,
    position: 0,
    created_at: nextTime(),
    exhibits: [],
    ...fields,
  };
}

function demo(): { works: MockWork[]; halls: MockHall[] } {
  const night = mockWork({
    title: "Звёздная ночь",
    author: "Винсент Ван Гог",
    era: "1889",
    seen_at: "MoMA, Нью-Йорк",
    seen_on: "2025-05-02",
    notes: "Небо будто дышит. Вживую мазки гораздо толще, чем на репродукциях.",
    tags: ["ночь", "пейзаж"],
    images: [mockImage()],
  });
  const irises = mockWork({
    title: "Ирисы",
    author: "Винсент Ван Гог",
    era: "1889",
    tags: ["цветы"],
    images: [mockImage()],
  });
  const lunch = mockWork({
    title: "Обед на небоскрёбе",
    kind: "photo",
    era: "1932",
    seen_at: "Выставка в Мультимедиа Арт Музее",
    images: [mockImage()],
  });
  const hall = mockHall({
    title: "Ночь и звёзды",
    description: "Всё, где темно и красиво",
    exhibits: [{ work_id: night.id_, caption: "С неё всё началось" }],
  });
  night.hall_ids = [hall.id_];
  return { works: [night, irises, lunch], halls: [hall] };
}

const works = new Map<string, MockWork>();
const halls = new Map<string, MockHall>();

/** Заменить работы и залы; без аргументов — демонстрационные */
export function resetMuseum(
  items?: ReadonlyArray<MockWork>,
  hallItems: ReadonlyArray<MockHall> = [],
): void {
  const data = items ? { works: items, halls: hallItems } : demo();
  works.clear();
  halls.clear();
  data.works.forEach((work) => works.set(work.id_, structuredClone(work)));
  data.halls.forEach((hall) => halls.set(hall.id_, structuredClone(hall)));
}

resetMuseum();

export function storedWorks(): MockWork[] {
  return [...works.values()];
}

export function storedHalls(): MockHall[] {
  return [...halls.values()].sort((a, b) => a.position - b.position);
}

function matches(work: MockWork, params: URLSearchParams): boolean {
  const kind = params.get("kind");
  const author = params.get("author")?.toLowerCase();
  const tag = params.get("tag");
  const century = params.get("century");
  const hall = params.get("hall_id");
  const place = params.get("seen_at")?.toLowerCase();
  const search = params.get("search")?.toLowerCase();
  const text = [work.title, work.author, work.notes, work.seen_at].join(" ").toLowerCase();
  return (
    (!kind || work.kind === kind) &&
    (!author || work.author?.toLowerCase() === author) &&
    (!tag || work.tags.includes(tag)) &&
    (!century || work.century === Number(century)) &&
    (!hall || work.hall_ids.includes(hall)) &&
    (!place || work.seen_at?.toLowerCase() === place) &&
    (!search || text.includes(search))
  );
}

/** Группы обзора, как WorkRepository._groups: частые первыми, обложка последней работы */
function groups<K extends string | number>(keyOf: (work: MockWork) => ReadonlyArray<K>) {
  const result = new Map<K, { key: K; count: number; cover_image_id: string | null }>();
  [...works.values()]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .forEach((work) =>
      keyOf(work).forEach((key) => {
        const group = result.get(key) ?? { key, count: 0, cover_image_id: null };
        group.count += 1;
        group.cover_image_id ??= work.images[0]?.id_ ?? null;
        result.set(key, group);
      }),
    );
  return [...result.values()].sort((a, b) => b.count - a.count);
}

function only<T>(value: T | null): T[] {
  return value === null ? [] : [value];
}

function hallSummary(hall: MockHall) {
  const coverWork =
    works.get(hall.cover_work_id ?? "") ?? works.get(hall.exhibits[0]?.work_id ?? "");
  const { exhibits, ...rest } = hall;
  return {
    ...rest,
    works: exhibits.length,
    cover_image_id: coverWork?.images[0]?.id_ ?? null,
  };
}

function hallView(hall: MockHall) {
  return {
    ...hallSummary(hall),
    exhibits: hall.exhibits.flatMap(({ work_id, caption }, position) => {
      const work = works.get(work_id);
      return work ? [{ position, caption, work }] : [];
    }),
  };
}

/** Переставить элемент списка на место index */
function moved<T>(items: ReadonlyArray<T>, item: T, index: number): T[] {
  const rest = items.filter((other) => other !== item);
  rest.splice(Math.min(index, rest.length), 0, item);
  return rest;
}

const FIELD_NAMES: Readonly<Record<string, keyof MockWork>> = {
  seen_at: "seen_at",
  seen_on: "seen_on",
};

function applyWork(work: MockWork, body: Record<string, unknown>): MockWork {
  const next = { ...work, updated_at: nextTime() } as MockWork & Record<string, unknown>;
  Object.entries(body).forEach(([key, value]) => {
    next[FIELD_NAMES[key] ?? key] = value;
  });
  if ("era" in body) {
    next.century = centuryOf(next.era);
  }
  return next;
}

const url = (path: string) => apiUrl(`/museum${path}`);
const ok = () => HttpResponse.json({ status: "ok" });
const notFound = (detail = "Работа не найдена") => HttpResponse.json({ detail }, { status: 404 });

/** Цвет заглушки изображения по его UUID, чтобы работы в режиме mock различались */
export function placeholderSvg(id: string): string {
  const hue = parseInt(id.slice(0, 6), 16) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><defs><linearGradient id="g" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 70% 55%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360} 60% 25%)"/></linearGradient></defs><rect width="400" height="500" fill="url(#g)"/></svg>`;
}

/** Поддельный Museum API; форматы ответов совпадают с services/museum/main.py */
export const museumHandlers = [
  http.get(url("/overview"), () =>
    HttpResponse.json({
      total: works.size,
      authors: groups((work) => only(work.author)),
      kinds: groups((work) => [work.kind]),
      tags: groups((work) => work.tags),
      centuries: groups((work) => only(work.century)),
      places: groups((work) => only(work.seen_at)),
    }),
  ),
  http.get(url("/works/daily"), () => {
    const pictured = storedWorks().filter((work) => work.images.length);
    return HttpResponse.json({ work: pictured[0] ?? null });
  }),
  http.get(url("/works/random"), ({ request }) => {
    const exclude = new URL(request.url).searchParams.get("exclude");
    const pictured = storedWorks().filter((work) => work.images.length && work.id_ !== exclude);
    return HttpResponse.json({ work: pictured[0] ?? null });
  }),
  http.get(url("/works"), ({ request }) => {
    const params = new URL(request.url).searchParams;
    const items = storedWorks()
      .filter((work) => matches(work, params))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return HttpResponse.json({ items, next_cursor: null });
  }),
  http.post(url("/works"), async ({ request }) => {
    const body = (await request.json()) as Record<string, unknown>;
    const work = applyWork(mockWork({ title: String(body.title) }), body);
    works.set(work.id_, work);
    return HttpResponse.json({ id: work.id_ }, { status: 201 });
  }),
  http.post(url("/works/bulk-delete"), async ({ request }) => {
    const ids = (await request.json()) as string[];
    const deleted = ids.filter((id) => works.delete(id)).length;
    halls.forEach((hall) => {
      hall.exhibits = hall.exhibits.filter((exhibit) => !ids.includes(exhibit.work_id));
    });
    return HttpResponse.json({ deleted });
  }),
  http.get(url("/works/:id"), ({ params }) => {
    const work = works.get(String(params.id));
    return work ? HttpResponse.json(work) : notFound();
  }),
  http.patch(url("/works/:id"), async ({ params, request }) => {
    const work = works.get(String(params.id));
    if (!work) {
      return notFound();
    }
    works.set(work.id_, applyWork(work, (await request.json()) as Record<string, unknown>));
    return ok();
  }),
  http.post(url("/works/:id/images"), async ({ params, request }) => {
    const work = works.get(String(params.id));
    if (!work) {
      return notFound();
    }
    const form = await request.formData();
    const caption = form.get("caption");
    const image = mockImage({
      position: work.images.length,
      caption: typeof caption === "string" ? caption : null,
    });
    works.set(work.id_, { ...work, images: [...work.images, image] });
    return HttpResponse.json({ id: image.id_ }, { status: 201 });
  }),
  http.get(
    url("/images/:id/content"),
    ({ params }) =>
      new HttpResponse(placeholderSvg(String(params.id)), {
        headers: { "Content-Type": "image/svg+xml" },
      }),
  ),
  http.patch(url("/images/:id"), async ({ params, request }) => {
    const owner = storedWorks().find((work) =>
      work.images.some((image) => image.id_ === params.id),
    );
    const image = owner?.images.find((item) => item.id_ === params.id);
    if (!owner || !image) {
      return notFound("Изображение не найдено");
    }
    const body = (await request.json()) as { position?: number; caption?: string | null };
    const updated = { ...image, ...(body.caption === undefined ? {} : { caption: body.caption }) };
    const others = owner.images.map((item) => (item === image ? updated : item));
    const images = body.position === undefined ? others : moved(others, updated, body.position);
    works.set(owner.id_, {
      ...owner,
      images: images.map((item, position) => ({ ...item, position })),
    });
    return ok();
  }),
  http.delete(url("/images/:id"), ({ params }) => {
    const owner = storedWorks().find((work) =>
      work.images.some((image) => image.id_ === params.id),
    );
    if (!owner) {
      return notFound("Изображение не найдено");
    }
    works.set(owner.id_, {
      ...owner,
      images: owner.images.filter((image) => image.id_ !== params.id),
    });
    return ok();
  }),
  http.get(url("/halls"), () => HttpResponse.json(storedHalls().map(hallSummary))),
  http.post(url("/halls"), async ({ request }) => {
    const body = (await request.json()) as { title: string; description?: string };
    const hall = mockHall({ ...body, position: halls.size });
    halls.set(hall.id_, hall);
    return HttpResponse.json({ id: hall.id_ }, { status: 201 });
  }),
  http.get(url("/halls/:id"), ({ params }) => {
    const hall = halls.get(String(params.id));
    return hall ? HttpResponse.json(hallView(hall)) : notFound("Зал не найден");
  }),
  http.patch(url("/halls/:id"), async ({ params, request }) => {
    const hall = halls.get(String(params.id));
    if (!hall) {
      return notFound("Зал не найден");
    }
    const { position, ...body } = (await request.json()) as Partial<MockHall>;
    Object.assign(hall, body);
    if (position !== undefined) {
      moved(storedHalls(), hall, position).forEach((item, index) => {
        item.position = index;
      });
    }
    return ok();
  }),
  http.delete(url("/halls/:id"), ({ params }) => {
    const id = String(params.id);
    if (!halls.delete(id)) {
      return notFound("Зал не найден");
    }
    works.forEach((work) => {
      work.hall_ids = work.hall_ids.filter((hallId) => hallId !== id);
    });
    return ok();
  }),
  http.post(url("/halls/:id/works"), async ({ params, request }) => {
    const hall = halls.get(String(params.id));
    const { work_id } = (await request.json()) as { work_id: string };
    const work = works.get(work_id);
    if (!hall || !work) {
      return notFound(hall ? "Работа не найдена" : "Зал не найден");
    }
    if (!hall.exhibits.some((exhibit) => exhibit.work_id === work_id)) {
      hall.exhibits.push({ work_id, caption: null });
      work.hall_ids = [...work.hall_ids, hall.id_];
    }
    return ok();
  }),
  http.patch(url("/halls/:id/works/:workId"), async ({ params, request }) => {
    const hall = halls.get(String(params.id));
    const exhibit = hall?.exhibits.find((item) => item.work_id === params.workId);
    if (!hall || !exhibit) {
      return notFound("Работы нет в этом зале");
    }
    const body = (await request.json()) as { position?: number; caption?: string | null };
    if (body.caption !== undefined) {
      exhibit.caption = body.caption;
    }
    if (body.position !== undefined) {
      hall.exhibits = moved(hall.exhibits, exhibit, body.position);
    }
    return ok();
  }),
  http.delete(url("/halls/:id/works/:workId"), ({ params }) => {
    const hall = halls.get(String(params.id));
    const work = works.get(String(params.workId));
    if (!hall?.exhibits.some((item) => item.work_id === params.workId)) {
      return notFound("Работы нет в этом зале");
    }
    hall.exhibits = hall.exhibits.filter((item) => item.work_id !== params.workId);
    if (work) {
      work.hall_ids = work.hall_ids.filter((id) => id !== hall.id_);
    }
    return ok();
  }),
];
