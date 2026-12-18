import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

type Kind = "plan" | "bug";

interface MockTask {
  id_: string;
  kind: Kind;
  area: string;
  text: string;
  done: boolean;
  images: string[];
}

/** Совпадает с Area и AREA_TITLES в services/roadmap/enums.py */
const AREAS = [
  { area: "general", title: "Общее" },
  { area: "center", title: "Командный центр" },
  { area: "development", title: "Разработка" },
  { area: "planner", title: "План дня" },
  { area: "notes", title: "Заметки" },
  { area: "publications", title: "Публикации" },
  { area: "diary", title: "Дневник" },
  { area: "museum", title: "Личный музей" },
  { area: "care", title: "Здоровье и уход" },
  { area: "media", title: "Фото и видео" },
  { area: "tracker", title: "Трекер" },
  { area: "wishlist", title: "Покупки" },
  { area: "credentials", title: "Учётные данные" },
  { area: "telegram", title: "Telegram" },
  { area: "exporter", title: "Перенос данных" },
];
const MODIFIED_AT = "2026-12-18T10:30:00Z";
/** Заглушка скриншота в режиме mock */
const SCREENSHOT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#334"/><rect x="20" y="20" width="180" height="16" rx="4" fill="#99a"/><rect x="20" y="50" width="280" height="110" rx="6" fill="#556"/></svg>`;

const task = (area: string, text: string, done = false, kind: Kind = "plan"): MockTask => ({
  id_: crypto.randomUUID(),
  kind,
  area,
  text,
  done,
  images: [],
});

function demoTasks(): MockTask[] {
  return [
    task("notes", "Перенос между папками перетаскиванием"),
    task("notes", "Поиск по тегам", true),
    task("notes", "Экспорт в `Markdown`"),
    task("wishlist", "Сортировка по цене", true),
    task("credentials", "Не сохраняется группа при создании", false, "bug"),
  ];
}

const state: { tasks: MockTask[] } = { tasks: [] };

/** Записи для тестов; пустой список — центр без записей */
export function resetRoadmap(tasks: MockTask[] = demoTasks()): void {
  state.tasks = tasks;
}

resetRoadmap();

const areaIndex = (area: string) => AREAS.findIndex((item) => item.area === area);

export function mockRoadmap() {
  const tasks = [...state.tasks].sort((a, b) => areaIndex(a.area) - areaIndex(b.area));
  return { modified_at: tasks.length ? MODIFIED_AT : null, areas: AREAS, tasks };
}

/** Поставить запись на position среди записей того же вида и сервиса, как сервис */
function place(entry: MockTask, position: number | undefined): void {
  state.tasks = state.tasks.filter((item) => item !== entry);
  const siblings = state.tasks.filter(
    (item) => item.kind === entry.kind && item.area === entry.area,
  );
  const before = siblings[Math.min(position ?? siblings.length, siblings.length)];
  const last = siblings.at(-1);
  let at = state.tasks.length;
  if (before) {
    at = state.tasks.indexOf(before);
  } else if (last) {
    at = state.tasks.indexOf(last) + 1;
  }
  state.tasks.splice(at, 0, entry);
}

const OK = { status: "ok" };
const notFound = () => HttpResponse.json({ detail: "Запись не найдена" }, { status: 404 });
const url = (path: string) => apiUrl(`/roadmap${path}`);

interface Body {
  kind?: Kind;
  area?: string;
  text?: string;
  done?: boolean;
  position?: number;
}

export const roadmapHandlers = [
  http.get(url(""), () => HttpResponse.json(mockRoadmap())),
  http.get(url("/export"), () =>
    HttpResponse.json({
      markdown: state.tasks.map((item) => `- [${item.done ? "x" : " "}] ${item.text}`).join("\n"),
    }),
  ),
  http.post(url("/tasks"), async ({ request }) => {
    const body = (await request.json()) as Body;
    if (areaIndex(body.area ?? "") < 0) {
      return HttpResponse.json({ detail: "Неизвестный сервис" }, { status: 422 });
    }
    const created = task(body.area ?? "general", body.text ?? "", false, body.kind ?? "plan");
    place(created, body.position);
    return HttpResponse.json({ id: created.id_ }, { status: 201 });
  }),
  http.patch(url("/tasks/:id"), async ({ params, request }) => {
    const entry = state.tasks.find(({ id_ }) => id_ === params.id);
    if (!entry) return notFound();
    const { position, ...fields } = (await request.json()) as Body;
    const moved = fields.area !== undefined && fields.area !== entry.area;
    Object.assign(entry, fields);
    if (position !== undefined || moved) place(entry, position);
    return HttpResponse.json(OK);
  }),
  http.post(url("/tasks/:id/images"), ({ params }) => {
    const entry = state.tasks.find(({ id_ }) => id_ === params.id);
    if (!entry) return notFound();
    const id = crypto.randomUUID();
    entry.images = [...entry.images, id];
    return HttpResponse.json({ id }, { status: 201 });
  }),
  http.get(
    url("/images/:id/content"),
    () =>
      new HttpResponse(SCREENSHOT_SVG, {
        headers: { "Content-Type": "image/svg+xml" },
      }),
  ),
  http.delete(url("/images/:id"), ({ params }) => {
    const entry = state.tasks.find(({ images }) => images.includes(String(params.id)));
    if (!entry) return notFound();
    entry.images = entry.images.filter((id) => id !== params.id);
    return HttpResponse.json(OK);
  }),
  http.delete(url("/tasks/:id"), ({ params }) => {
    const before = state.tasks.length;
    state.tasks = state.tasks.filter(({ id_ }) => id_ !== params.id);
    return state.tasks.length < before ? HttpResponse.json(OK) : notFound();
  }),
];
