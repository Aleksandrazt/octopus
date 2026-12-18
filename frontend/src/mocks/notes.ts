import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

/** Шаг в формате ReadStep из services/notes/schema/note.py */
export interface MockStep {
  id_: string;
  text: string;
  done: boolean;
  day_plan: boolean;
  position: number;
}

/** Запись в формате ReadNote из services/notes/schema/note.py */
export interface MockNote {
  id_: string;
  kind: "note" | "idea" | "goal";
  title: string | null;
  body: string;
  folder_id: string | null;
  tags: string[];
  pinned: boolean;
  archived: boolean;
  day_plan: boolean;
  goal_status: "active" | "paused" | "done" | null;
  horizon: "month" | "quarter" | "year" | "someday" | null;
  target_date: string | null;
  publication_id: string | null;
  steps: MockStep[];
  created_at: string;
  updated_at: string;
}

export interface MockFolder {
  id_: string;
  name: string;
}

let created = 0;

/** Время растёт с каждой записью, чтобы «сначала новые» были предсказуемы */
function nextTime(): string {
  return new Date(Date.UTC(2026, 11, 1) + (created += 1) * 60_000).toISOString();
}

export function mockStep(text: string, fields: Partial<MockStep> = {}): MockStep {
  return { id_: crypto.randomUUID(), text, done: false, day_plan: false, position: 0, ...fields };
}

export function mockNote(fields: Partial<MockNote> = {}): MockNote {
  const at = nextTime();
  const kind = fields.kind ?? "note";
  return {
    id_: crypto.randomUUID(),
    kind,
    title: null,
    body: "",
    folder_id: null,
    tags: [],
    pinned: false,
    archived: false,
    day_plan: false,
    goal_status: kind === "goal" ? "active" : null,
    horizon: null,
    target_date: null,
    publication_id: null,
    steps: [],
    created_at: at,
    updated_at: at,
    ...fields,
  };
}

const TRAVEL = "0e0e0000-0000-4000-8000-000000000001";

function demoFolders(): MockFolder[] {
  return [{ id_: TRAVEL, name: "Путешествия" }];
}

function demoNotes(): MockNote[] {
  return [
    mockNote({ body: "Купить краски для скетчбука #покупки", tags: ["покупки"] }),
    mockNote({
      kind: "idea",
      title: "Пост про осьминогов",
      body: "У осьминога три сердца и голубая кровь.\nСделать карусель из фактов.",
      tags: ["пост"],
      pinned: true,
    }),
    mockNote({
      kind: "goal",
      title: "Выучить испанский до B1",
      body: "Чтобы спокойно говорить в поездке.",
      folder_id: TRAVEL,
      horizon: "year",
      day_plan: true,
      steps: [
        mockStep("Пройти учебник A2", { done: true, position: 0 }),
        mockStep("Найти разговорный клуб", { day_plan: true, position: 1 }),
      ],
    }),
  ];
}

const notes = new Map<string, MockNote>();
const folders = new Map<string, MockFolder>();
let publicationsEnabled = true;

/** Заменить записи и папки; без аргументов — демонстрационные */
export function resetNotes(
  items: ReadonlyArray<MockNote> = demoNotes(),
  folderItems: ReadonlyArray<MockFolder> = demoFolders(),
  publications = true,
): void {
  notes.clear();
  folders.clear();
  items.forEach((item) => notes.set(item.id_, structuredClone(item)));
  folderItems.forEach((folder) => folders.set(folder.id_, { ...folder }));
  publicationsEnabled = publications;
}

resetNotes();

export function storedNotes(): MockNote[] {
  return [...notes.values()];
}

/** Поиск как у сервиса, упрощённо: подстрока заголовка, текста или шага */
function matches(note: MockNote, params: URLSearchParams): boolean {
  const kinds = params.getAll("kind");
  const folder = params.get("folder_id");
  const tag = params.get("tag");
  const search = params.get("search")?.toLowerCase();
  const text = [note.title, note.body, ...note.steps.map((step) => step.text)]
    .join(" ")
    .toLowerCase();
  return (
    note.archived === (params.get("archived") === "true") &&
    (!kinds.length || kinds.includes(note.kind)) &&
    (params.get("inbox") !== "true" || note.folder_id === null) &&
    (!folder || note.folder_id === folder) &&
    (!tag || note.tags.includes(tag)) &&
    (params.get("day_plan") !== "true" || note.day_plan) &&
    (!search || text.includes(search))
  );
}

function counts<T>(values: ReadonlyArray<T>): Map<T, number> {
  const result = new Map<T, number>();
  values.forEach((value) => result.set(value, (result.get(value) ?? 0) + 1));
  return result;
}

const notFound = () => HttpResponse.json({ detail: "Запись не найдена" }, { status: 404 });
const url = (path: string) => apiUrl(`/notes${path}`);
const ok = () => HttpResponse.json({ status: "ok" });

function touch(note: MockNote, changes: Partial<MockNote>): void {
  const next = { ...note, ...changes, updated_at: nextTime() };
  // Те же правила, что goal_policy.py: у не-цели нет полей цели, у новой цели — «в работе»
  if (changes.kind !== undefined && changes.kind !== "goal") {
    Object.assign(next, { goal_status: null, horizon: null, target_date: null });
  } else if (changes.kind === "goal" && note.kind !== "goal") {
    next.goal_status = "active";
  }
  notes.set(note.id_, next);
}

function findStep(id: string): [MockNote, MockStep] | undefined {
  for (const note of notes.values()) {
    const step = note.steps.find((item) => item.id_ === id);
    if (step) {
      return [note, step];
    }
  }
  return undefined;
}

/** Поддельный Notes API; форматы ответов совпадают с services/notes/main.py */
export const notesHandlers = [
  http.get(url("/items"), ({ request }) => {
    const params = new URL(request.url).searchParams;
    const items = storedNotes()
      .filter((note) => matches(note, params))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return HttpResponse.json({ items, next_cursor: null });
  }),
  http.post(url("/items"), async ({ request }) => {
    const body = (await request.json()) as Partial<MockNote>;
    const note = mockNote(body);
    notes.set(note.id_, note);
    return HttpResponse.json({ id: note.id_ }, { status: 201 });
  }),
  http.post(url("/items/bulk-delete"), async ({ request }) => {
    const ids = (await request.json()) as string[];
    return HttpResponse.json({ deleted: ids.filter((id) => notes.delete(id)).length });
  }),
  http.get(url("/items/:id"), ({ params }) => {
    const note = notes.get(String(params.id));
    return note ? HttpResponse.json(note) : notFound();
  }),
  http.patch(url("/items/:id"), async ({ params, request }) => {
    const note = notes.get(String(params.id));
    if (!note) {
      return notFound();
    }
    touch(note, (await request.json()) as Partial<MockNote>);
    return ok();
  }),
  http.post(url("/items/:id/publication-draft"), ({ params }) => {
    const note = notes.get(String(params.id));
    if (!publicationsEnabled) {
      return HttpResponse.json({ detail: "Публикации не подключены к заметкам" }, { status: 503 });
    }
    if (!note) {
      return notFound();
    }
    const id = note.publication_id ?? crypto.randomUUID();
    notes.set(note.id_, { ...note, publication_id: id });
    return HttpResponse.json({ id }, { status: 201 });
  }),
  http.post(url("/items/:id/steps"), async ({ params, request }) => {
    const note = notes.get(String(params.id));
    if (!note) {
      return notFound();
    }
    const { text } = (await request.json()) as { text: string };
    const step = mockStep(text, { position: note.steps.length });
    touch(note, { steps: [...note.steps, step] });
    return HttpResponse.json({ id: step.id_ }, { status: 201 });
  }),
  http.patch(url("/steps/:id"), async ({ params, request }) => {
    const found = findStep(String(params.id));
    if (!found) {
      return HttpResponse.json({ detail: "Шаг не найден" }, { status: 404 });
    }
    const [note, step] = found;
    const changes = (await request.json()) as Partial<MockStep>;
    touch(note, {
      steps: note.steps.map((item) => (item === step ? { ...item, ...changes } : item)),
    });
    return ok();
  }),
  http.delete(url("/steps/:id"), ({ params }) => {
    const found = findStep(String(params.id));
    if (!found) {
      return HttpResponse.json({ detail: "Шаг не найден" }, { status: 404 });
    }
    const [note, step] = found;
    touch(note, { steps: note.steps.filter((item) => item !== step) });
    return ok();
  }),
  http.get(url("/tags"), () => {
    const usage = counts(
      storedNotes()
        .filter((n) => !n.archived)
        .flatMap((n) => n.tags),
    );
    return HttpResponse.json(
      [...usage]
        .sort(([a, x], [b, y]) => y - x || a.localeCompare(b, "ru"))
        .map(([name, count]) => ({ name, count })),
    );
  }),
  http.get(url("/folders"), () => {
    const usage = counts(
      storedNotes()
        .filter((n) => !n.archived)
        .map((n) => n.folder_id),
    );
    return HttpResponse.json(
      [...folders.values()]
        .sort((a, b) => a.name.localeCompare(b.name, "ru"))
        .map(({ id_, name }) => ({ id_, name, count: usage.get(id_) ?? 0 })),
    );
  }),
  http.post(url("/folders"), async ({ request }) => {
    const { name } = (await request.json()) as { name: string };
    if ([...folders.values()].some((f) => f.name.toLowerCase() === name.toLowerCase())) {
      return HttpResponse.json({ detail: "Такая папка уже есть" }, { status: 409 });
    }
    const folder = { id_: crypto.randomUUID(), name };
    folders.set(folder.id_, folder);
    return HttpResponse.json({ id: folder.id_ }, { status: 201 });
  }),
  http.patch(url("/folders/:id"), async ({ params, request }) => {
    const folder = folders.get(String(params.id));
    if (!folder) {
      return HttpResponse.json({ detail: "Папка не найдена" }, { status: 404 });
    }
    const { name } = (await request.json()) as { name: string };
    folders.set(folder.id_, { ...folder, name });
    return ok();
  }),
  http.delete(url("/folders/:id"), ({ params }) => {
    const id = String(params.id);
    if (!folders.delete(id)) {
      return HttpResponse.json({ detail: "Папка не найдена" }, { status: 404 });
    }
    // Как ON DELETE SET NULL: записи папки возвращаются во «Входящие»
    storedNotes()
      .filter((note) => note.folder_id === id)
      .forEach((note) => notes.set(note.id_, { ...note, folder_id: null }));
    return ok();
  }),
  http.get(url("/inbox"), () =>
    HttpResponse.json({
      count: storedNotes().filter((note) => !note.archived && note.folder_id === null).length,
    }),
  ),
  http.get(url("/features"), () => HttpResponse.json({ publications: publicationsEnabled })),
];
