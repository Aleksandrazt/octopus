import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

type Status = "planned" | "in_progress" | "done" | "cancelled";
type Priority = "high" | "medium" | "low" | null;

interface MockItem {
  id_: string;
  text: string;
  status: Status;
  priority: Priority;
}

interface MockSection {
  id_: string;
  title: string;
  items: MockItem[];
}

interface MockPart {
  id_: string;
  title: string;
  sections: MockSection[];
}

const MODIFIED_AT = "2026-12-15T10:30:00Z";
const STAGES = [
  { title: "1. Минимальная инфраструктура", status: "Реализовано", result: "Gateway и CI" },
  { title: "6. Новые личные модули", status: "Запланировано", result: "Дела и книги" },
];

const item = (text: string, status: Status = "planned", priority: Priority = null): MockItem => ({
  id_: crypto.randomUUID(),
  text,
  status,
  priority,
});

const section = (title: string, items: MockItem[]): MockSection => ({
  id_: crypto.randomUUID(),
  title,
  items,
});

/** Планы как после переноса docs/progress.md */
function demoParts(): MockPart[] {
  return [
    {
      id_: crypto.randomUUID(),
      title: "Что сделано",
      sections: [
        section("Web UI: дневник", [item("Календарь месяца", "done"), item("Видео", "done")]),
        section("Web UI: покупки", [
          item("Сортировка по цене внутри валюты", "done"),
          item("Экспорт в `CSV`", "in_progress", "high"),
          item("Импорт из Excel", "cancelled"),
        ]),
      ],
    },
    {
      id_: crypto.randomUUID(),
      title: "Планы развития",
      sections: [
        section("Списки дел на день", [
          item("Список дел", "planned", "low"),
          item("План на день", "planned", "high"),
        ]),
      ],
    },
  ];
}

const state: { parts: MockPart[]; stages: typeof STAGES } = { parts: [], stages: [] };

/** Планы для тестов; пустой список — состояние до переноса из документа */
export function resetRoadmap(parts: MockPart[] | null = demoParts()): void {
  state.parts = parts ?? [];
  state.stages = parts ? STAGES : [];
}

resetRoadmap();

/** Счётчики и состояние как в services/roadmap/schema.py: отменённые не учитываются */
function counts(done: number, total: number) {
  return { done, total, percent: total ? Math.floor((done * 100) / total) : 0 };
}

function serializeSection({ id_, title, items }: MockSection) {
  const active = items.filter(({ status }) => status !== "cancelled");
  const done = active.filter(({ status }) => status === "done").length;
  const started = done > 0 || items.some(({ status }) => status === "in_progress");
  const progress = !items.length
    ? "notes"
    : done === active.length
      ? "done"
      : started
        ? "in_progress"
        : "planned";
  return {
    id_,
    title,
    items: items.map((entry) => ({ ...entry, done: entry.status === "done" })),
    counts: counts(done, active.length),
    progress,
  };
}

function sum(list: ReadonlyArray<{ counts: { done: number; total: number } }>) {
  return counts(
    list.reduce((total, { counts: c }) => total + c.done, 0),
    list.reduce((total, { counts: c }) => total + c.total, 0),
  );
}

export function mockRoadmap() {
  const parts = state.parts.map(({ id_, title, sections }) => {
    const serialized = sections.map(serializeSection);
    return { id_, title, sections: serialized, counts: sum(serialized) };
  });
  return {
    modified_at: parts.length ? MODIFIED_AT : null,
    stages: state.stages,
    parts,
    counts: sum(parts),
  };
}

const allSections = () => state.parts.flatMap((part) => part.sections);
const allItems = () => allSections().flatMap((entry) => entry.items);

/** Переставить запись внутри массива или вставить на position */
function place<T>(list: T[], entry: T, position: number | undefined): void {
  const index = list.indexOf(entry);
  if (index >= 0) list.splice(index, 1);
  list.splice(Math.min(position ?? list.length, list.length), 0, entry);
}

const OK = { status: "ok" };
const notFound = (detail: string) => HttpResponse.json({ detail }, { status: 404 });
const url = (path: string) => apiUrl(`/roadmap${path}`);

interface Body {
  title?: string;
  text?: string;
  status?: Status;
  priority?: Priority;
  part_id?: string;
  section_id?: string;
  position?: number;
}

export const roadmapHandlers = [
  http.get(url(""), () => HttpResponse.json(mockRoadmap())),
  http.post(url("/import"), () => {
    if (state.parts.length) {
      return HttpResponse.json({ imported: false, parts: 0, sections: 0, items: 0 });
    }
    resetRoadmap();
    return HttpResponse.json({
      imported: true,
      parts: state.parts.length,
      sections: allSections().length,
      items: allItems().length,
    });
  }),
  http.get(url("/export"), () =>
    HttpResponse.json({
      markdown: state.parts
        .map(
          (part) => `## ${part.title}\n\n${part.sections.map((s) => `### ${s.title}`).join("\n")}`,
        )
        .join("\n\n"),
    }),
  ),
  http.post(url("/parts"), async ({ request }) => {
    const { title = "" } = (await request.json()) as Body;
    const part = { id_: crypto.randomUUID(), title, sections: [] };
    state.parts.push(part);
    return HttpResponse.json({ id: part.id_ }, { status: 201 });
  }),
  http.patch(url("/parts/:id"), async ({ params, request }) => {
    const part = state.parts.find(({ id_ }) => id_ === params.id);
    if (!part) return notFound("Часть не найдена");
    const body = (await request.json()) as Body;
    part.title = body.title ?? part.title;
    if (body.position !== undefined) place(state.parts, part, body.position);
    return HttpResponse.json(OK);
  }),
  http.delete(url("/parts/:id"), ({ params }) => {
    state.parts = state.parts.filter(({ id_ }) => id_ !== params.id);
    return HttpResponse.json(OK);
  }),
  http.post(url("/sections"), async ({ request }) => {
    const { part_id, title = "" } = (await request.json()) as Body;
    const part = state.parts.find(({ id_ }) => id_ === part_id);
    if (!part) return HttpResponse.json({ detail: "Часть не найдена" }, { status: 422 });
    const created = section(title, []);
    part.sections.push(created);
    return HttpResponse.json({ id: created.id_ }, { status: 201 });
  }),
  http.patch(url("/sections/:id"), async ({ params, request }) => {
    const owner = state.parts.find((part) => part.sections.some(({ id_ }) => id_ === params.id));
    const current = owner?.sections.find(({ id_ }) => id_ === params.id);
    if (!owner || !current) return notFound("Раздел не найден");
    const body = (await request.json()) as Body;
    current.title = body.title ?? current.title;
    const target = state.parts.find(({ id_ }) => id_ === body.part_id) ?? owner;
    if (target !== owner) owner.sections.splice(owner.sections.indexOf(current), 1);
    if (target !== owner || body.position !== undefined) {
      place(target.sections, current, body.position);
    }
    return HttpResponse.json(OK);
  }),
  http.delete(url("/sections/:id"), ({ params }) => {
    for (const part of state.parts) {
      part.sections = part.sections.filter(({ id_ }) => id_ !== params.id);
    }
    return HttpResponse.json(OK);
  }),
  http.post(url("/items"), async ({ request }) => {
    const body = (await request.json()) as Body;
    const target = allSections().find(({ id_ }) => id_ === body.section_id);
    if (!target) return HttpResponse.json({ detail: "Раздел не найден" }, { status: 422 });
    const created = item(body.text ?? "", body.status, body.priority ?? null);
    target.items.push(created);
    return HttpResponse.json({ id: created.id_ }, { status: 201 });
  }),
  http.patch(url("/items/:id"), async ({ params, request }) => {
    const owner = allSections().find((entry) => entry.items.some(({ id_ }) => id_ === params.id));
    const current = owner?.items.find(({ id_ }) => id_ === params.id);
    if (!owner || !current) return notFound("Пункт не найден");
    const { section_id, position, ...changes } = (await request.json()) as Body;
    Object.assign(current, changes);
    const target = allSections().find(({ id_ }) => id_ === section_id) ?? owner;
    if (target !== owner) owner.items.splice(owner.items.indexOf(current), 1);
    if (target !== owner || position !== undefined) place(target.items, current, position);
    return HttpResponse.json(OK);
  }),
  http.delete(url("/items/:id"), ({ params }) => {
    for (const entry of allSections()) {
      entry.items = entry.items.filter(({ id_ }) => id_ !== params.id);
    }
    return HttpResponse.json(OK);
  }),
];
