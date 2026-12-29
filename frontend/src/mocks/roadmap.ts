import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

type Kind = "plan" | "bug";

interface MockTask {
  id_: string;
  /** null — запись «Осьминога» */
  project_id: string | null;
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
  { area: "moodboards", title: "Мудборды" },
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
  project_id: null,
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

interface MockProject {
  id_: string;
  name: string;
  areas: { area: string; title: string }[];
}

const GENERAL = { area: "general", title: "Общее" };

function demoProject(): MockProject {
  return {
    id_: "0f0f0000-0000-4000-8000-000000000001",
    name: "Сайт-портфолио",
    areas: [GENERAL, { area: "0f0f0000000040008000000000000011", title: "Дизайн" }],
  };
}

function demoProjectTasks({ id_, areas }: MockProject): MockTask[] {
  const design = areas[1]?.area ?? GENERAL.area;
  return [
    task(GENERAL.area, "Купить домен", true),
    task(design, "Макет главной страницы"),
    task(design, "Съезжает меню на телефоне", false, "bug"),
  ].map((item) => ({ ...item, project_id: id_ }));
}

const state: { tasks: MockTask[]; projects: MockProject[] } = { tasks: [], projects: [] };

/** Записи для тестов; пустой список — центр без записей */
export function resetRoadmap(tasks: MockTask[] = demoTasks()): void {
  const project = demoProject();
  state.projects = [project];
  state.tasks = [...tasks, ...demoProjectTasks(project)];
}

resetRoadmap();

const areaIndex = (area: string) => AREAS.findIndex((item) => item.area === area);

export function mockRoadmap() {
  const tasks = state.tasks
    .filter((item) => item.project_id === null)
    .sort((a, b) => areaIndex(a.area) - areaIndex(b.area));
  return { modified_at: tasks.length ? MODIFIED_AT : null, areas: AREAS, tasks };
}

/** Проект с записями, как его отдаёт сервис */
export function mockProject(name: string) {
  const project = state.projects.find((item) => item.name === name);
  return project && projectBoard(project);
}

function projectBoard(project: MockProject) {
  const index = (key: string) => project.areas.findIndex(({ area }) => area === key);
  const tasks = state.tasks
    .filter((item) => item.project_id === project.id_)
    .sort((a, b) => index(a.area) - index(b.area));
  return { ...project, modified_at: tasks.length ? MODIFIED_AT : null, tasks };
}

function projectProgress(projectId: string, kind: Kind) {
  const own = state.tasks.filter((item) => item.project_id === projectId && item.kind === kind);
  return { done: own.filter((item) => item.done).length, total: own.length };
}

/** Поставить запись на position среди записей того же вида и сервиса, как сервис */
function place(entry: MockTask, position: number | undefined): void {
  state.tasks = state.tasks.filter((item) => item !== entry);
  const siblings = state.tasks.filter(
    (item) =>
      item.project_id === entry.project_id && item.kind === entry.kind && item.area === entry.area,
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
const projectNotFound = () => HttpResponse.json({ detail: "Проект не найден" }, { status: 404 });
const url = (path: string) => apiUrl(`/roadmap${path}`);

interface Body {
  project_id?: string;
  kind?: Kind;
  area?: string;
  text?: string;
  done?: boolean;
  position?: number;
}

const projectHandlers = [
  http.get(url("/projects"), () =>
    HttpResponse.json({
      projects: state.projects.map(({ id_, name }) => ({
        id_,
        name,
        plans: projectProgress(id_, "plan"),
        bugs: projectProgress(id_, "bug"),
      })),
    }),
  ),
  http.post(url("/projects"), async ({ request }) => {
    const { name } = (await request.json()) as { name: string };
    const project = { id_: crypto.randomUUID(), name, areas: [GENERAL] };
    state.projects.push(project);
    return HttpResponse.json({ id: project.id_ }, { status: 201 });
  }),
  http.get(url("/projects/:id"), ({ params }) => {
    const project = state.projects.find(({ id_ }) => id_ === params.id);
    return project ? HttpResponse.json(projectBoard(project)) : projectNotFound();
  }),
  http.get(url("/projects/:id/export"), ({ params }) => {
    const project = state.projects.find(({ id_ }) => id_ === params.id);
    return project ? HttpResponse.json({ markdown: `# ${project.name}\n` }) : projectNotFound();
  }),
  http.patch(url("/projects/:id"), async ({ params, request }) => {
    const project = state.projects.find(({ id_ }) => id_ === params.id);
    if (!project) return projectNotFound();
    Object.assign(project, (await request.json()) as { name: string });
    return HttpResponse.json(OK);
  }),
  http.delete(url("/projects/:id"), ({ params }) => {
    state.projects = state.projects.filter(({ id_ }) => id_ !== params.id);
    state.tasks = state.tasks.filter((item) => item.project_id !== params.id);
    return HttpResponse.json(OK);
  }),
  http.post(url("/projects/:id/areas"), async ({ params, request }) => {
    const project = state.projects.find(({ id_ }) => id_ === params.id);
    if (!project) return projectNotFound();
    const { title } = (await request.json()) as { title: string };
    const id = crypto.randomUUID();
    project.areas = [...project.areas, { area: id.replaceAll("-", ""), title }];
    return HttpResponse.json({ id }, { status: 201 });
  }),
  http.patch(url("/projects/:id/areas/:area"), async ({ params, request }) => {
    const project = state.projects.find(({ id_ }) => id_ === params.id);
    if (!project) return projectNotFound();
    const { title } = (await request.json()) as { title: string };
    project.areas = project.areas.map((item) =>
      item.area === params.area ? { ...item, title } : item,
    );
    return HttpResponse.json(OK);
  }),
  http.delete(url("/projects/:id/areas/:area"), ({ params }) => {
    const project = state.projects.find(({ id_ }) => id_ === params.id);
    if (!project) return projectNotFound();
    project.areas = project.areas.filter(({ area }) => area !== params.area);
    state.tasks
      .filter((item) => item.project_id === project.id_ && item.area === params.area)
      .forEach((item) => {
        item.area = GENERAL.area;
        place(item, undefined);
      });
    return HttpResponse.json(OK);
  }),
];

export const roadmapHandlers = [
  ...projectHandlers,
  http.get(url(""), () => HttpResponse.json(mockRoadmap())),
  http.get(url("/export"), () =>
    HttpResponse.json({
      markdown: mockRoadmap()
        .tasks.map((item) => `- [${item.done ? "x" : " "}] ${item.text}`)
        .join("\n"),
    }),
  ),
  http.post(url("/tasks"), async ({ request }) => {
    const body = (await request.json()) as Body;
    const project = state.projects.find(({ id_ }) => id_ === body.project_id);
    if (!(project?.areas ?? AREAS).some(({ area }) => area === body.area)) {
      return HttpResponse.json({ detail: "Неизвестный сервис" }, { status: 422 });
    }
    const created = task(body.area ?? "general", body.text ?? "", false, body.kind ?? "plan");
    created.project_id = project?.id_ ?? null;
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
