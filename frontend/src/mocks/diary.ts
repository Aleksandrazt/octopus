import { format, subDays, subYears } from "date-fns";
import { http, HttpResponse } from "msw";

import { titleFromPattern } from "@/features/diary/templates";

import { placed } from "./ordering";
import { apiUrl } from "./url";

/** Фото в формате ReadPhoto из services/diary/schema/entry.py */
export interface MockPhoto {
  id_: string;
  content_type: string;
  size: number;
  caption: string | null;
  position: number;
  tags: string[];
  day_cover: boolean;
  created_at: string;
  content_url: string;
  kind: "photo" | "video";
}

/** Запись в формате ReadEntry */
export interface MockEntry {
  id_: string;
  entry_date: string;
  title: string | null;
  text: string | null;
  template_id: string | null;
  values: Record<string, number | string | Record<string, number | string>[]>;
  photos: MockPhoto[];
  created_at: string;
  updated_at: string;
}

interface MockColumn {
  id: string;
  label: string;
  kind: "number" | "text" | "choice";
  unit: string | null;
  options?: string[] | null;
}

type MockRow = Record<string, number | string>;

interface MockField extends Omit<MockColumn, "kind"> {
  kind: "number" | "text" | "choice" | "list";
  columns: MockColumn[] | null;
  group_by?: string | null;
  preset?: MockRow[] | null;
}

/** Шаблон в формате ReadTemplate из services/diary/schema/template.py */
export interface MockTemplate {
  id_: string;
  name: string;
  fields: MockField[];
  show_in_memories: boolean;
  counts_as_activity: boolean;
  required_media: "photo" | "video" | null;
  display: "default" | "quote";
  title_pattern: string | null;
  follow_up_template_id: string | null;
  created_at: string;
  updated_at: string;
}

export function mockTemplate(
  fields: Partial<MockTemplate> & Pick<MockTemplate, "name" | "fields">,
): MockTemplate {
  const now = new Date().toISOString();
  return {
    id_: crypto.randomUUID(),
    show_in_memories: false,
    counts_as_activity: true,
    required_media: null,
    display: "default",
    title_pattern: null,
    follow_up_template_id: null,
    created_at: now,
    updated_at: now,
    ...fields,
  };
}

const ISO_DATE = "yyyy-MM-dd";
const PALETTE = ["#f472b6", "#fb923c", "#38bdf8", "#34d399", "#a78bfa", "#facc15"];

function kindOf(contentType: string): MockPhoto["kind"] {
  return contentType.startsWith("video/") ? "video" : "photo";
}

export function mockPhoto(fields: Partial<MockPhoto> = {}): MockPhoto {
  const id = fields.id_ ?? crypto.randomUUID();
  const contentType = fields.content_type ?? "image/svg+xml";
  return {
    id_: id,
    kind: kindOf(contentType),
    content_type: contentType,
    size: 1024,
    caption: null,
    position: 0,
    tags: [],
    day_cover: false,
    created_at: new Date().toISOString(),
    content_url: `/diary/photos/${id}/content`,
    ...fields,
  };
}

export function mockEntry(fields: Partial<MockEntry> & Pick<MockEntry, "entry_date">): MockEntry {
  const now = new Date().toISOString();
  return {
    id_: crypto.randomUUID(),
    title: null,
    text: null,
    template_id: null,
    values: {},
    photos: [],
    created_at: now,
    updated_at: now,
    ...fields,
  };
}

const daysAgo = (days: number) => format(subDays(new Date(), days), ISO_DATE);
const yearsAgo = (years: number) => format(subYears(new Date(), years), ISO_DATE);

const text = (id: string, label: string): MockField => ({
  id,
  label,
  kind: "text",
  unit: null,
  columns: null,
});
const number = (id: string, label: string, unit: string | null = null): MockField => ({
  id,
  label,
  kind: "number",
  unit,
  columns: null,
});

/** Типы по умолчанию, как в миграции services/diary 0004_entry_templates */
const QUOTE = mockTemplate({
  id_: "0d1a0000-0000-4000-8000-000000000001",
  name: "Цитата",
  display: "quote",
  fields: [text("author", "Автор"), text("source", "Источник")],
});
const DANCE = mockTemplate({
  id_: "0d1a0000-0000-4000-8000-000000000002",
  name: "Танцы",
  required_media: "video",
  show_in_memories: true,
  title_pattern: "{Подо что танцую}",
  fields: [text("music", "Подо что танцую")],
});
const MUSIC = mockTemplate({
  id_: "0d1a0000-0000-4000-8000-000000000003",
  name: "Музыка",
  required_media: "video",
  show_in_memories: true,
  title_pattern: "{Что пою или играю}",
  fields: [text("piece", "Что пою или играю")],
});
const BODY = mockTemplate({
  id_: "0d1a0000-0000-4000-8000-000000000004",
  name: "Состояние тела",
  required_media: "photo",
  title_pattern: "Замер от {дата}",
  fields: [
    number("weight", "Вес", "кг"),
    number("waist", "Талия", "см"),
    number("hips", "Бёдра", "см"),
  ],
});
const MUSCLE_GROUPS = ["Ноги", "Руки", "Пресс", "Спина"];
const SORENESS_LEVELS = ["нет", "лёгкая", "сильная"];
/** Типы, как после миграции services/diary 0006_workout_plan_soreness */
const SORENESS = mockTemplate({
  id_: "0d1a0000-0000-4000-8000-000000000006",
  name: "Крепатура",
  title_pattern: "Крепатура {дата}",
  fields: MUSCLE_GROUPS.map((label, index) => ({
    id: `sore_${index + 1}`,
    label,
    kind: "choice",
    unit: null,
    columns: null,
    options: SORENESS_LEVELS,
  })),
});
const SPORT = mockTemplate({
  id_: "0d1a0000-0000-4000-8000-000000000005",
  name: "Спорт",
  title_pattern: "Тренировка {дата}",
  follow_up_template_id: SORENESS.id_,
  fields: [
    {
      id: "exercises",
      label: "Упражнения",
      kind: "list",
      unit: null,
      group_by: "group",
      preset: null,
      columns: [
        { id: "name", label: "Упражнение", kind: "text", unit: null },
        {
          id: "group",
          label: "Группа мышц",
          kind: "choice",
          unit: null,
          options: MUSCLE_GROUPS,
        },
        { id: "sets", label: "Подходы", kind: "number", unit: null },
        { id: "reps", label: "Повторы", kind: "number", unit: null },
        { id: "weight", label: "Рабочий вес", kind: "number", unit: "кг" },
        {
          id: "weight_mode",
          label: "Вес указан",
          kind: "choice",
          unit: null,
          options: ["общий", "на каждую руку"],
        },
      ],
    },
  ],
});

export const DEFAULT_TEMPLATES = { QUOTE, DANCE, MUSIC, BODY, SPORT, SORENESS } as const;

function demoTemplates(): MockTemplate[] {
  return [QUOTE, DANCE, MUSIC, BODY, SPORT, SORENESS];
}

function demoEntries(): MockEntry[] {
  const body = [
    [56, 63.4, 72, 98],
    [42, 62.8, 71, 97.5],
    [28, 62.1, 70, 97],
    [14, 61.7, 69.5, 96],
    [1, 61.2, 68.5, 95.5],
  ] as const;
  const squat = [40, 42.5, 45, 47.5, 50];
  return [
    ...body.map(([days, weight, waist, hips]) =>
      mockEntry({
        entry_date: daysAgo(days),
        template_id: BODY.id_,
        values: { weight, waist, hips },
        photos: [mockPhoto({ caption: "Фигура", tags: ["прогресс"] })],
      }),
    ),
    ...squat.map((weight, index) =>
      mockEntry({
        entry_date: daysAgo(58 - index * 14),
        template_id: SPORT.id_,
        values: {
          exercises: [
            { name: "Присед", group: "Ноги", sets: 4, reps: 8, weight, weight_mode: "общий" },
            {
              name: "Мёртвый жук",
              group: "Пресс",
              sets: 3,
              reps: 10,
              weight: 2 + index * 0.5,
              weight_mode: "на каждую руку",
            },
            { name: "Скручивания", group: "Пресс", sets: 3, reps: 12 + index * 2 },
          ],
        },
      }),
    ),
    ...squat.map((_, index) =>
      mockEntry({
        // Крепатура на следующий день после тренировки; сегодня остаётся одна запись с фото
        entry_date: daysAgo(57 - index * 14),
        template_id: SORENESS.id_,
        values: {
          sore_1: SORENESS_LEVELS[index % 3] ?? "нет",
          sore_3: index < 2 ? "лёгкая" : "нет",
        },
      }),
    ),
    mockEntry({
      entry_date: daysAgo(5),
      text: "Счастье — это когда тебя понимают.",
      template_id: QUOTE.id_,
      values: { author: "Георгий Полонский", source: "«Доживём до понедельника»" },
    }),
    mockEntry({
      entry_date: daysAgo(12),
      text: "Делай, что должно, и будь что будет.",
      template_id: QUOTE.id_,
      values: { author: "Марк Аврелий" },
    }),
    mockEntry({
      entry_date: daysAgo(2),
      template_id: DANCE.id_,
      values: { music: "Romeo Santos — Propuesta Indecente" },
      photos: [mockPhoto({ content_type: "video/mp4", caption: "Связка", tags: ["танцы"] })],
    }),
    mockEntry({
      entry_date: daysAgo(0),
      title: "Первый снег",
      text: "Утром всё побелело, гуляли в парке до темноты.",
      photos: [mockPhoto({ caption: "Парк", tags: ["зима", "прогулка"] })],
    }),
    mockEntry({
      entry_date: daysAgo(3),
      title: "Кот освоил новую коробку",
      photos: [
        mockPhoto({ caption: "Барсик", tags: ["кот"] }),
        mockPhoto({ position: 1, tags: ["кот", "дом"] }),
      ],
    }),
    mockEntry({ entry_date: daysAgo(9), text: "Дочитала книгу, хочется продолжения." }),
    mockEntry({
      entry_date: yearsAgo(1),
      title: "Ужин с семьёй",
      photos: [mockPhoto({ caption: "Все вместе", tags: ["семья"] })],
    }),
    mockEntry({
      entry_date: yearsAgo(2),
      title: "Каток",
      photos: [mockPhoto({ tags: ["зима", "семья"] })],
    }),
    mockEntry({
      entry_date: format(subDays(subYears(new Date(), 1), 150), ISO_DATE),
      title: "Отпуск у моря",
      photos: [
        mockPhoto({ caption: "Закат", tags: ["море", "отпуск"] }),
        mockPhoto({ position: 1, caption: "Пляж", tags: ["море"] }),
      ],
    }),
  ];
}

const entries = new Map<string, MockEntry>();
const templates = new Map<string, MockTemplate>();
/** Загруженные в режиме моков файлы; у демо-фото картинка рисуется на лету */
const uploads = new Map<string, Blob>();
/** SHA-256 загруженных файлов, как у колонки sha256 в services/diary/models/entry.py */
const hashes = new Map<string, string>();

async function sha256(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Заменить содержимое дневника; без аргументов — демонстрационные записи и шаблоны */
/** Заголовок по шаблону типа записи, как его собирает Diary */
function withTitle(entry: MockEntry): MockEntry {
  const template = entry.template_id ? templates.get(entry.template_id) : undefined;
  if (!template?.title_pattern) {
    return entry;
  }
  const title = titleFromPattern(
    {
      id: template.id_,
      name: template.name,
      fields: template.fields.map(({ group_by, preset, options, columns, ...field }) => ({
        ...field,
        options: options ?? null,
        columns: columns?.map((column) => ({ ...column, options: column.options ?? null })) ?? null,
        groupBy: group_by ?? null,
        preset: preset ?? null,
      })),
      showInMemories: template.show_in_memories,
      countsAsActivity: template.counts_as_activity,
      requiredMedia: template.required_media,
      display: template.display,
      titlePattern: template.title_pattern,
      followUpTemplateId: template.follow_up_template_id,
    },
    entry.entry_date,
    entry.values,
  );
  return { ...entry, title };
}

export function resetDiary(
  items?: ReadonlyArray<MockEntry>,
  itemTemplates: ReadonlyArray<MockTemplate> = items ? [] : demoTemplates(),
): void {
  templates.clear();
  itemTemplates.forEach((template) => templates.set(template.id_, structuredClone(template)));
  entries.clear();
  uploads.clear();
  hashes.clear();
  // Демо-записям заголовок собирается так же, как при сохранении в Diary
  (items ?? demoEntries().map(withTitle)).forEach((entry) =>
    entries.set(entry.id_, structuredClone(entry)),
  );
}

resetDiary();

export function diaryEntries(): MockEntry[] {
  return [...entries.values()];
}

export function diaryTemplates(): MockTemplate[] {
  return [...templates.values()];
}

type NewField = Omit<MockField, "id" | "columns"> & {
  id?: string;
  columns: (Omit<MockColumn, "id"> & { id?: string })[] | null;
};

/** Идентификаторы новым полям и колонкам, как default_factory в services/diary */
function withIds(fields: NewField[]): MockField[] {
  return fields.map((field) => ({
    ...field,
    id: field.id ?? crypto.randomUUID().slice(0, 12),
    columns:
      field.columns?.map((column) => ({
        ...column,
        id: column.id ?? crypto.randomUUID().slice(0, 12),
      })) ?? null,
  }));
}

/** Запись для воспоминаний: только обычная, без шаблона */
function memorable(entry: MockEntry): boolean {
  return !entry.template_id;
}

function allPhotos() {
  return diaryEntries().flatMap((entry) => entry.photos.map((photo) => ({ entry, photo })));
}

function findPhoto(id: string) {
  return allPhotos().find(({ photo }) => photo.id_ === id);
}

/** Цветная картинка с подписью вместо настоящего файла */
function placeholderImage(photo: MockPhoto): string {
  const color = PALETTE[photo.id_.charCodeAt(0) % PALETTE.length];
  const label = photo.caption ?? photo.tags[0] ?? "фото";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="#1e1b4b"/>` +
    `</linearGradient></defs><rect width="400" height="400" fill="url(#g)"/>` +
    `<text x="200" y="215" font-family="sans-serif" font-size="36" fill="white" ` +
    `text-anchor="middle">${label}</text></svg>`
  );
}

function byDate(a: MockEntry, b: MockEntry) {
  return a.entry_date.localeCompare(b.entry_date) || a.created_at.localeCompare(b.created_at);
}

function calendar(year: number, month: number) {
  const prefix = `${year}-${String(month).padStart(2, "0")}-`;
  const days = new Map<string, MockEntry[]>();
  diaryEntries()
    .filter((entry) => entry.entry_date.startsWith(prefix))
    .sort(byDate)
    .forEach((entry) => days.set(entry.entry_date, [...(days.get(entry.entry_date) ?? []), entry]));
  return [...days]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, items]) => {
      const media = items.flatMap((entry) => entry.photos);
      const photos = media.filter((photo) => photo.kind === "photo");
      // Как в Diary: выбранное фото, иначе первое; фото скрытых типов сами обложкой не становятся
      const cover =
        photos.find((photo) => photo.day_cover) ??
        items
          .filter(memorable)
          .flatMap((entry) => entry.photos)
          .find((photo) => photo.kind === "photo");
      return {
        entry_date: date,
        entries: items.length,
        photos: photos.length,
        videos: media.length - photos.length,
        cover_url: cover?.content_url ?? null,
      };
    });
}

function tagUsage() {
  const counts = new Map<string, number>();
  allPhotos().forEach(({ photo }) =>
    photo.tags.forEach((tag) => counts.set(tag, (counts.get(tag) ?? 0) + 1)),
  );
  return [...counts]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b, "ru"))
    .map(([name, count]) => ({ name, count }));
}

function shuffled<T>(items: T[]): T[] {
  return items
    .map((item) => ({ item, key: Math.random() }))
    .sort((a, b) => a.key - b.key)
    .map(({ item }) => item);
}

const notFound = (detail: string) => HttpResponse.json({ detail }, { status: 404 });
const ok = () => HttpResponse.json({ status: "ok" });
const url = (path: string) => apiUrl(`/diary${path}`);

/** Поддельный Diary API; форматы ответов совпадают с services/diary/main.py */
export const diaryHandlers = [
  http.get(url("/calendar"), ({ request }) => {
    const params = new URL(request.url).searchParams;
    return HttpResponse.json(calendar(Number(params.get("year")), Number(params.get("month"))));
  }),
  http.get(url("/entries"), ({ request }) => {
    const params = new URL(request.url).searchParams;
    const from = params.get("date_from") ?? "0000-01-01";
    const to = params.get("date_to") ?? "9999-12-31";
    const template = params.get("template_id");
    const items = diaryEntries()
      .filter((entry) => entry.entry_date >= from && entry.entry_date <= to)
      .filter((entry) => !template || entry.template_id === template)
      .sort(byDate);
    return HttpResponse.json({
      items: params.get("direction") === "asc" ? items : items.reverse(),
      next_cursor: null,
    });
  }),
  http.post(url("/entries"), async ({ request }) => {
    const body = (await request.json()) as Pick<
      MockEntry,
      "entry_date" | "title" | "text" | "template_id" | "values"
    >;
    const entry = withTitle(mockEntry(body));
    entries.set(entry.id_, entry);
    return HttpResponse.json({ id: entry.id_ }, { status: 201 });
  }),
  http.post(url("/entries/bulk-delete"), async ({ request }) => {
    const ids = (await request.json()) as string[];
    return HttpResponse.json({ deleted: ids.filter((id) => entries.delete(id)).length });
  }),
  http.patch(url("/entries/:id"), async ({ params, request }) => {
    const entry = entries.get(String(params.id));
    if (!entry) {
      return notFound("Запись дневника не найдена");
    }
    const before = entry.entry_date;
    Object.assign(entry, await request.json(), { updated_at: new Date().toISOString() });
    Object.assign(entry, withTitle(entry));
    // Как в Diary: при переносе на другой день фото записи перестают быть обложкой
    if (entry.entry_date !== before) {
      entry.photos.forEach((photo) => (photo.day_cover = false));
    }
    return ok();
  }),
  http.post(url("/entries/:id/photos"), async ({ params, request }) => {
    const entry = entries.get(String(params.id));
    if (!entry) {
      return notFound("Запись дневника не найдена");
    }
    const form = await request.formData();
    const file = form.get("file") as File;
    const hash = await sha256(file);
    // Такой же файл в любой записи этого дня не сохраняется второй раз
    const existing = [...entries.values()]
      .filter((other) => other.entry_date === entry.entry_date)
      .flatMap((other) => other.photos)
      .find((other) => hashes.get(other.id_) === hash);
    if (existing) {
      return HttpResponse.json({ id: existing.id_, duplicate: true });
    }
    const photo = mockPhoto({
      content_type: file.type || "image/png",
      size: file.size,
      caption: (form.get("caption") as string | null) ?? null,
      tags: form.getAll("tags").map(String),
      position: entry.photos.length,
    });
    entry.photos.push(photo);
    uploads.set(photo.id_, file);
    hashes.set(photo.id_, hash);
    return HttpResponse.json({ id: photo.id_, duplicate: false }, { status: 201 });
  }),
  http.get(url("/photos"), ({ request }) => {
    const tag = (new URL(request.url).searchParams.get("tag") ?? "").trim().toLowerCase();
    const found = allPhotos()
      .filter(({ photo }) => photo.tags.includes(tag))
      .sort((a, b) => byDate(b.entry, a.entry) || a.photo.position - b.photo.position)
      .map(({ entry, photo }) => ({ ...photo, entry_id: entry.id_, entry_date: entry.entry_date }));
    return HttpResponse.json(found);
  }),
  http.get(url("/photos/:id/content"), ({ params }) => {
    const id = String(params.id);
    const upload = uploads.get(id);
    if (upload) {
      return new HttpResponse(upload, { headers: { "Content-Type": upload.type } });
    }
    const found = findPhoto(id);
    return found
      ? new HttpResponse(placeholderImage(found.photo), {
          headers: { "Content-Type": "image/svg+xml" },
        })
      : notFound("Фотография не найдена");
  }),
  http.patch(url("/photos/:id"), async ({ params, request }) => {
    const found = findPhoto(String(params.id));
    if (!found) {
      return notFound("Фотография не найдена");
    }
    const { position, ...changes } = (await request.json()) as Partial<MockPhoto>;
    Object.assign(found.photo, changes);
    if (position !== undefined) {
      found.entry.photos = placed(found.entry.photos, found.photo, position);
    }
    return ok();
  }),
  http.put(url("/photos/:id/day-cover"), ({ params }) => {
    const found = findPhoto(String(params.id));
    if (!found) {
      return notFound("Фотография не найдена");
    }
    diaryEntries()
      .filter((entry) => entry.entry_date === found.entry.entry_date)
      .flatMap((entry) => entry.photos)
      .forEach((photo) => (photo.day_cover = photo === found.photo));
    return ok();
  }),
  http.delete(url("/photos/:id"), ({ params }) => {
    const found = findPhoto(String(params.id));
    if (!found) {
      return notFound("Фотография не найдена");
    }
    found.entry.photos = found.entry.photos.filter((photo) => photo !== found.photo);
    return ok();
  }),
  http.get(url("/memories/on-this-day"), ({ request }) => {
    const on = new URL(request.url).searchParams.get("on") ?? "";
    const items = diaryEntries()
      .filter(memorable)
      .filter((entry) => entry.entry_date.slice(5) === on.slice(5) && entry.entry_date < on)
      .sort((a, b) => byDate(b, a));
    return HttpResponse.json(items);
  }),
  http.get(url("/memories/random"), ({ request }) => {
    const limit = Number(new URL(request.url).searchParams.get("limit") ?? 6);
    return HttpResponse.json(shuffled(diaryEntries().filter(memorable)).slice(0, limit));
  }),
  http.get(url("/templates"), () =>
    HttpResponse.json(diaryTemplates().sort((a, b) => a.name.localeCompare(b.name, "ru"))),
  ),
  http.post(url("/templates"), async ({ request }) => {
    const body = (await request.json()) as Omit<MockTemplate, "id_" | "fields"> & {
      fields: NewField[];
    };
    if (diaryTemplates().some((item) => item.name.toLowerCase() === body.name.toLowerCase())) {
      return HttpResponse.json({ detail: "Шаблон с таким названием уже есть" }, { status: 409 });
    }
    const template = mockTemplate({
      ...body,
      fields: withIds(body.fields),
    });
    templates.set(template.id_, template);
    return HttpResponse.json({ id: template.id_ }, { status: 201 });
  }),
  http.patch(url("/templates/:id"), async ({ params, request }) => {
    const template = templates.get(String(params.id));
    if (!template) {
      return notFound("Шаблон записи не найден");
    }
    const body = (await request.json()) as Partial<Omit<MockTemplate, "fields">> & {
      fields?: NewField[];
    };
    Object.assign(template, body, { fields: body.fields ? withIds(body.fields) : template.fields });
    return ok();
  }),
  http.delete(url("/templates/:id"), ({ params }) => {
    const id = String(params.id);
    const used = diaryEntries().filter((entry) => entry.template_id === id).length;
    if (used) {
      return HttpResponse.json(
        { detail: `По шаблону есть записи (${used}), сначала удали их или смени им тип` },
        { status: 409 },
      );
    }
    return templates.delete(id) ? ok() : notFound("Шаблон записи не найден");
  }),
  http.get(url("/tags"), () => HttpResponse.json(tagUsage())),
];
