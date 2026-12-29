import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

/** Задача в формате ответа Development (BitrixTask) */
export interface MockTask {
  id: number;
  title: string;
  description: string | null;
  status: number;
  priority: number;
  deadline: string | null;
  created_at: string | null;
  changed_at: string | null;
  group_id: number | null;
  group: { id: number; name: string } | null;
  creator: { id: number; name: string } | null;
  responsible: { id: number; name: string } | null;
  tags: string[];
  /** Роли владельца вебхука, по которым задача попадает в выборку */
  roles: string[];
  /** Задача разложена в колонку «Сделаю на неделе» личного плана */
  planned?: boolean;
}

interface MockComment {
  id: number;
  author_id: number | null;
  author_name: string;
  created_at: string | null;
  text: string;
  files: { id: number; name: string; is_image: boolean }[];
}

interface MockProject {
  id_: string;
  name: string;
  local_path: string;
  description: string | null;
  repository: string | null;
  default_branch: string;
  bitrix_groups: { id: number; name: string }[];
  created_at: string;
  updated_at: string;
}

const HOUR_MS = 3_600_000;
const fromNow = (hours: number) => new Date(Date.now() + hours * HOUR_MS).toISOString();
const SITE = { id: 7, name: "Сайт" };
const BACKEND = { id: 9, name: "Бэкенд" };
const ME = { id: 19, name: "Саша" };
const LEAD = { id: 3, name: "Иван Петров" };

export function mockTask(fields: Partial<MockTask> & Pick<MockTask, "id" | "title">): MockTask {
  return {
    description: null,
    status: 3,
    priority: 1,
    deadline: null,
    created_at: fromNow(-240),
    changed_at: fromNow(-24),
    group_id: null,
    group: null,
    creator: LEAD,
    responsible: ME,
    tags: [],
    roles: ["responsible"],
    ...fields,
  };
}

function demoTasks(): MockTask[] {
  return [
    mockTask({
      id: 101,
      title: "Экспорт отчёта в Excel",
      priority: 2,
      deadline: fromNow(-5),
      group_id: SITE.id,
      group: SITE,
      tags: ["отчёты", "P1"],
      description:
        "Нужен [b]экспорт[/b] отчёта.\n[list][*]Колонки как на экране[*]Фильтры сохраняются[/list]\nМакет: [url=https://example.com/mock]ссылка[/url]",
    }),
    mockTask({
      id: 102,
      title: "Поправить вёрстку формы",
      deadline: fromNow(30),
      group_id: SITE.id,
      group: SITE,
      tags: ["вёрстка"],
    }),
    mockTask({
      id: 103,
      title: "Логи запросов к API",
      group_id: BACKEND.id,
      group: BACKEND,
      deadline: fromNow(4),
    }),
    mockTask({ id: 104, title: "Обновить зависимости", priority: 0, planned: true }),
    mockTask({ id: 105, title: "Ревью миграций", status: 2, group_id: BACKEND.id, group: BACKEND }),
    mockTask({ id: 106, title: "Закрытая задача", status: 5, group_id: SITE.id, group: SITE }),
    mockTask({
      id: 107,
      title: "Проверить отчёт коллеги",
      roles: ["auditor"],
      responsible: LEAD,
      group_id: SITE.id,
      group: SITE,
    }),
  ];
}

function demoComments(): Record<number, MockComment[]> {
  return {
    101: [
      {
        id: 501,
        author_id: LEAD.id,
        author_name: LEAD.name,
        created_at: fromNow(-48),
        text: "Добавь ещё колонку [i]Сумма[/i]",
        files: [
          { id: 71, name: "макет.png", is_image: true },
          { id: 72, name: "макет-2.png", is_image: true },
          { id: 73, name: "смета.xlsx", is_image: false },
        ],
      },
      {
        id: 502,
        author_id: ME.id,
        author_name: ME.name,
        created_at: fromNow(-47),
        text: "Ок, сделаю",
        files: [],
      },
    ],
  };
}

function demoProjects(): MockProject[] {
  return [
    mockProject({ name: "site-frontend", local_path: "F:\\Code\\site", bitrix_groups: [SITE] }),
  ];
}

export function mockProject(fields: Partial<MockProject> & Pick<MockProject, "name">): MockProject {
  return {
    id_: crypto.randomUUID(),
    local_path: "F:\\Code\\repo",
    description: null,
    repository: null,
    default_branch: "main",
    bitrix_groups: [],
    created_at: fromNow(-500),
    updated_at: fromNow(-100),
    ...fields,
  };
}

const bitrixGroups = [SITE, BACKEND, { id: 12, name: "Мобильное приложение" }];

let tasks = demoTasks();
let comments = demoComments();
let projects = demoProjects();
/** Свои отметки очерёдности по номеру задачи в формате ReadTaskMark */
let taskMarks = new Map<number, string>();
/** Своя раскладка: номер задачи → день YYYY-MM-DD */
let taskDays = new Map<number, string>();

/** Возвращает демо-данные раздела; тесты передают свои задачи, репозитории и отметки */
export function resetDevelopment(
  options: { tasks?: MockTask[]; projects?: MockProject[]; marks?: Record<number, string> } = {},
) {
  taskDays = new Map();
  tasks = options.tasks ?? demoTasks();
  comments = demoComments();
  projects = options.projects ?? demoProjects();
  taskMarks = new Map(
    Object.entries(options.marks ?? {}).map(([id, queue]) => [Number(id), queue]),
  );
}

/** Раскладка по дням для проверок в тестах */
export function developmentTaskDays(): ReadonlyMap<number, string> {
  return taskDays;
}

/** Отметки очерёдности для проверок в тестах */
export function developmentTaskMarks(): ReadonlyMap<number, string> {
  return taskMarks;
}

function groupSummary(items: MockTask[]) {
  const counts = new Map<number | null, { id: number | null; name: string; count: number }>();
  for (const task of items) {
    const key = task.group?.id ?? null;
    const current = counts.get(key) ?? {
      id: key,
      name: task.group?.name ?? "Без проекта",
      count: 0,
    };
    current.count += 1;
    counts.set(key, current);
  }
  return [...counts.values()].sort(
    (a, b) => Number(a.id === null) - Number(b.id === null) || a.name.localeCompare(b.name, "ru"),
  );
}

const publicTask = ({ roles: _roles, planned: _planned, ...task }: MockTask) => task;
const notFound = (detail: string) => HttpResponse.json({ detail }, { status: 404 });

export const developmentHandlers = [
  http.get(apiUrl("/bitrix/tasks/board"), ({ request }) => {
    const params = new URL(request.url).searchParams;
    const role = params.get("role") ?? "responsible";
    const statuses = params.getAll("status").map(Number);
    const withDeadline = params.get("has_deadline") === "true";
    const items = tasks.filter(
      (task) =>
        task.roles.includes(role) &&
        (!statuses.length || statuses.includes(task.status)) &&
        (!withDeadline || task.deadline !== null),
    );
    return HttpResponse.json({
      items: items.map(publicTask),
      groups: groupSummary(items),
      truncated: false,
    });
  }),
  http.get(apiUrl("/bitrix/plan"), () => {
    const open = tasks.filter((task) => task.status !== 5);
    const stage = (id: number, title: string, planned: boolean) => ({
      id,
      title,
      unplanned: !planned,
      items: open.filter((task) => Boolean(task.planned) === planned).map(publicTask),
    });
    return HttpResponse.json({
      owner_id: ME.id,
      stages: [stage(433, "Не спланированы", false), stage(435, "Сделаю на неделе", true)],
      truncated: false,
    });
  }),
  http.get(apiUrl("/bitrix/tasks/:id/comments"), ({ params }) => {
    const id = Number(params.id);
    if (!tasks.some((task) => task.id === id)) return notFound("Задача Битрикс24 не найдена");
    return HttpResponse.json({ items: comments[id] ?? [] });
  }),
  http.get(
    apiUrl("/bitrix/files/:id/content"),
    ({ params }) =>
      new HttpResponse(
        `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="100%" height="100%" fill="#2b4a7a"/><text x="50%" y="50%" fill="#fff" font-size="48" text-anchor="middle">Файл ${String(params.id)}</text></svg>`,
        { headers: { "Content-Type": "image/svg+xml" } },
      ),
  ),
  http.get(apiUrl("/bitrix/tasks/:id"), ({ params }) => {
    const task = tasks.find((item) => item.id === Number(params.id));
    return task ? HttpResponse.json(publicTask(task)) : notFound("Задача Битрикс24 не найдена");
  }),
  http.get(apiUrl("/bitrix/groups"), () => HttpResponse.json({ items: bitrixGroups })),
  http.get(apiUrl("/projects"), () =>
    HttpResponse.json({
      items: [...projects].sort((a, b) => a.name.localeCompare(b.name)),
      next_cursor: null,
    }),
  ),
  http.post(apiUrl("/projects"), async ({ request }) => {
    const body = (await request.json()) as Omit<MockProject, "id_" | "bitrix_groups">;
    const project = mockProject({ ...body });
    projects.push(project);
    return HttpResponse.json({ id: project.id_ }, { status: 201 });
  }),
  http.patch(apiUrl("/projects/:id"), async ({ params, request }) => {
    const project = projects.find((item) => item.id_ === params.id);
    if (!project) return notFound("Проект не найден");
    Object.assign(project, await request.json());
    return HttpResponse.json({ status: "ok" });
  }),
  http.put(apiUrl("/projects/:id/bitrix-groups"), async ({ params, request }) => {
    const project = projects.find((item) => item.id_ === params.id);
    if (!project) return notFound("Проект не найден");
    const { groups } = (await request.json()) as { groups: MockProject["bitrix_groups"] };
    project.bitrix_groups = [...groups].sort((a, b) => a.name.localeCompare(b.name, "ru"));
    return HttpResponse.json({ status: "ok" });
  }),
  http.post(apiUrl("/projects/bulk-delete"), async ({ request }) => {
    const ids = (await request.json()) as string[];
    const before = projects.length;
    projects = projects.filter((project) => !ids.includes(project.id_));
    return HttpResponse.json({ deleted: before - projects.length });
  }),
  http.get(apiUrl("/task-marks"), () =>
    HttpResponse.json({
      items: [...taskMarks].map(([task_id, queue]) => ({
        task_id,
        queue,
        updated_at: new Date().toISOString(),
      })),
    }),
  ),
  http.put(apiUrl("/task-marks/:id"), async ({ params, request }) => {
    const { queue } = (await request.json()) as { queue: string };
    taskMarks.set(Number(params.id), queue);
    return HttpResponse.json({ status: "ok" });
  }),
  http.delete(apiUrl("/task-marks/:id"), ({ params }) => {
    taskMarks.delete(Number(params.id));
    return HttpResponse.json({ status: "ok" });
  }),
  http.get(apiUrl("/task-days"), () =>
    HttpResponse.json({
      items: [...taskDays].map(([task_id, day]) => ({
        task_id,
        day,
        updated_at: new Date().toISOString(),
      })),
    }),
  ),
  http.put(apiUrl("/task-days/:id"), async ({ params, request }) => {
    const { day } = (await request.json()) as { day: string };
    taskDays.set(Number(params.id), day);
    return HttpResponse.json({ status: "ok" });
  }),
  http.delete(apiUrl("/task-days/:id"), ({ params }) => {
    taskDays.delete(Number(params.id));
    return HttpResponse.json({ status: "ok" });
  }),
];

/** Состояние env: наборы со значениями и содержимое файлов .env по репозиториям */
interface MockEnvSet {
  id: string;
  name: string;
  project_id: string;
  target: string;
  content: string;
  created_at: string;
  updated_at: string;
}

let envSets: MockEnvSet[] = [];
/** Файлы .env в репозиториях: ключ — `${projectId}:${target}` */
export const envFiles = new Map<string, string>();

/** Обработчики задач Worker по типу; тест может подменить результат или ошибку */
type WorkerHandler = (input: Record<string, unknown>) => { result?: unknown; error?: string };
export const workerHandlers = new Map<string, WorkerHandler>();
/** Отправленные задачи Worker по порядку */
export const workerCalls: { type: string; input: Record<string, unknown> }[] = [];
const workerStates = new Map<string, { status: string; result?: unknown; error?: string }>();

function envKeysOf(content: string): string[] {
  const keys: string[] = [];
  for (const line of content.split(/\r?\n/u)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/u.exec(line);
    if (match?.[1] && !keys.includes(match[1])) keys.push(match[1]);
  }
  return keys;
}

const publicEnvSet = ({ content, ...set }: MockEnvSet) => ({ ...set, keys: envKeysOf(content) });

export function mockEnvSet(
  fields: Partial<MockEnvSet> & Pick<MockEnvSet, "name" | "project_id">,
): MockEnvSet {
  return {
    id: crypto.randomUUID(),
    target: ".env",
    content: "DEBUG=1\nDB_URL=postgres://local\n",
    created_at: fromNow(-48),
    updated_at: fromNow(-24),
    ...fields,
  };
}

/** Папки с кодом для обзора: путь — вложенные папки; branch — репозиторий с remote */
const CODE_ROOTS = ["F:\\job", "F:\\Code"];
const codeTree: Readonly<
  Record<string, ReadonlyArray<{ name: string; remote?: string; branch?: string }>>
> = {
  "F:\\job": [{ name: "crm", remote: "git@git.example:job/crm.git", branch: "main" }],
  "F:\\Code": [
    { name: "clients" },
    { name: "octopus", remote: "git@github.com:me/octopus.git", branch: "main" },
    { name: "site", remote: "https://git.example/team/site.git", branch: "develop" },
  ],
  "F:\\Code\\clients": [{ name: "shop", branch: "master" }],
};

function codeFolder(path: string) {
  const parent = path.slice(0, path.lastIndexOf("\\"));
  const name = path.slice(path.lastIndexOf("\\") + 1);
  return codeTree[parent]?.find((item) => item.name === name);
}

function listCodeFolders(path: string | null) {
  if (path === null) {
    const folders = CODE_ROOTS.map((root) => ({ name: root, path: root, repository: false }));
    return { root: "", path: "", parent: null, folders, truncated: false };
  }
  const root = CODE_ROOTS.find((item) => path.toLowerCase().startsWith(item.toLowerCase()));
  const items = codeTree[path];
  if (!root || (!items && !codeFolder(path))) return null;
  return {
    root,
    path,
    parent: path === root ? "" : path.slice(0, path.lastIndexOf("\\")),
    folders: (items ?? []).map((item) => ({
      name: item.name,
      path: `${path}\\${item.name}`,
      repository: Boolean(item.branch),
    })),
    truncated: false,
  };
}

function defaultWorkerHandlers(): Map<string, WorkerHandler> {
  return new Map<string, WorkerHandler>([
    [
      "code_folders",
      (input) => {
        const listing = listCodeFolders(typeof input.path === "string" ? input.path : null);
        return listing ? { result: listing } : { error: "Папка не найдена" };
      },
    ],
    [
      "repository_info",
      (input) => {
        const folder = codeFolder(String(input.path));
        return {
          result: {
            repository: Boolean(folder?.branch),
            remote: folder?.remote ?? null,
            default_branch: folder?.branch ?? null,
          },
        };
      },
    ],
    [
      "project_env",
      () => ({
        result: {
          ok: false,
          truncated: false,
          files: [
            {
              template: ".env.example",
              env_file: ".env",
              env_exists: true,
              ok: false,
              missing: [{ key: "SECRET_KEY", example: "", comment: "" }],
              empty: ["SENTRY_DSN"],
              extra: ["LOCAL_ONLY"],
              snippet: "SECRET_KEY=",
              error: null,
            },
          ],
        },
      }),
    ],
    [
      "project_env_capture",
      (input) => {
        const target = String(input.target);
        const content = envFiles.get(`${String(input.project_id)}:${target}`);
        if (content === undefined) return { error: `Файл ${target} не найден` };
        const set = mockEnvSet({
          name: String(input.name),
          project_id: String(input.project_id),
          target,
          content,
        });
        envSets.push(set);
        return { result: { env_set_id: set.id, name: set.name, target, keys: envKeysOf(content) } };
      },
    ],
    [
      "project_env_apply",
      (input) => {
        const set = envSets.find((item) => item.id === input.env_set_id);
        if (!set) return { error: "Набор env не найден" };
        const key = `${String(input.project_id)}:${String(input.target)}`;
        const previous = envFiles.get(key) ?? "";
        envFiles.set(key, set.content);
        return {
          result: {
            target: input.target,
            keys: envKeysOf(set.content),
            written: true,
            previous_keys: envKeysOf(previous),
          },
        };
      },
    ],
  ]);
}

function resetWorker() {
  workerHandlers.clear();
  for (const [type, handler] of defaultWorkerHandlers()) workerHandlers.set(type, handler);
  workerCalls.length = 0;
  workerStates.clear();
  envFiles.clear();
}

/** Сбрасывает наборы env, задачи Worker и репозитории Git */
export function resetDevelopmentWorkspace(options: { envSets?: MockEnvSet[] } = {}) {
  envSets = options.envSets ?? [];
  resetWorker();
  repos.clear();
  registerGitHandlers();
}

resetWorker();

export const developmentExtraHandlers = [
  http.put(apiUrl("/tasks/:taskId"), async ({ params, request }) => {
    const { type, input } = (await request.json()) as {
      type: string;
      input: Record<string, unknown>;
    };
    workerCalls.push({ type, input });
    const handler = workerHandlers.get(type);
    const outcome = handler ? handler(input) : { error: `Неизвестный тип задачи ${type}` };
    workerStates.set(String(params.taskId), {
      status: outcome.error ? "failed" : "succeeded",
      ...outcome,
    });
    return HttpResponse.json({ id: params.taskId }, { status: 202 });
  }),
  http.get(apiUrl("/tasks/:taskId"), ({ params }) => {
    const state = workerStates.get(String(params.taskId));
    if (!state) return notFound("Задача не найдена");
    return HttpResponse.json({ id: params.taskId, ...state });
  }),
  http.get(apiUrl("/credentials/env-sets"), ({ request }) => {
    const projectId = new URL(request.url).searchParams.get("project_id");
    const items = envSets
      .filter((set) => !projectId || set.project_id === projectId)
      .sort((a, b) => a.name.localeCompare(b.name, "ru"));
    return HttpResponse.json({ items: items.map(publicEnvSet) });
  }),
  http.post(apiUrl("/credentials/env-sets/bulk-delete"), async ({ request }) => {
    const ids = (await request.json()) as string[];
    const before = envSets.length;
    envSets = envSets.filter((set) => !ids.includes(set.id));
    return HttpResponse.json({ deleted: before - envSets.length });
  }),
  http.post(apiUrl("/credentials/env-sets"), async ({ request }) => {
    const body = (await request.json()) as Pick<
      MockEnvSet,
      "name" | "project_id" | "target" | "content"
    >;
    if (envSets.some((set) => set.project_id === body.project_id && set.name === body.name)) {
      return HttpResponse.json({ detail: "Набор с таким названием уже есть" }, { status: 409 });
    }
    const set = mockEnvSet(body);
    envSets.push(set);
    return HttpResponse.json({ id: set.id }, { status: 201 });
  }),
  http.post(apiUrl("/credentials/env-sets/:id/reveal"), ({ params }) => {
    const set = envSets.find((item) => item.id === params.id);
    return set ? HttpResponse.json({ content: set.content }) : notFound("Набор env не найден");
  }),
  http.patch(apiUrl("/credentials/env-sets/:id"), async ({ params, request }) => {
    const set = envSets.find((item) => item.id === params.id);
    if (!set) return notFound("Набор env не найден");
    Object.assign(set, await request.json(), { updated_at: new Date().toISOString() });
    return HttpResponse.json({ status: "ok" });
  }),
];

/** Репозиторий в памяти для задач Git: ветки, stash, изменённые файлы */
interface MockRepo {
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: { status: string; path: string; conflict: boolean }[];
  local: { name: string; hash: string }[];
  remote: string[];
  /** Ветки, слитые в базу: ключ — имя базы */
  merged: Record<string, string[]>;
  stashes: { hash: string; subject: string }[];
}

export function mockRepo(fields: Partial<MockRepo> = {}): MockRepo {
  return {
    branch: "feature/report",
    upstream: "origin/feature/report",
    ahead: 2,
    behind: 1,
    files: [],
    local: [
      { name: "main", hash: "a".repeat(40) },
      { name: "feature/report", hash: "b".repeat(40) },
      { name: "fix/old", hash: "c".repeat(40) },
      { name: "feature/done", hash: "d".repeat(40) },
    ],
    remote: ["origin/main", "origin/feature/report"],
    merged: { main: ["fix/old", "feature/done"] },
    stashes: [{ hash: "e".repeat(40), subject: "On main: эксперимент" }],
    ...fields,
  };
}

/** Репозитории по UUID проекта; без записи используется общий по умолчанию */
export const repos = new Map<string, MockRepo>();
const repoOf = (input: Record<string, unknown>) => {
  const id = String(input.project_id);
  const repo = repos.get(id) ?? mockRepo();
  repos.set(id, repo);
  return repo;
};

const repoState = (repo: MockRepo) => ({
  branch: repo.branch,
  head: repo.local.find((item) => item.name === repo.branch)?.hash ?? null,
  upstream: repo.upstream,
  ahead: repo.ahead,
  behind: repo.behind,
  dirty: repo.files.length > 0,
  files: repo.files,
  truncated: false,
});

type GitWrite = (repo: MockRepo, input: Record<string, unknown>) => string | undefined;

/** Операции записи: строка — отказ Worker */
const GIT_WRITES: Record<string, GitWrite> = {
  fetch: () => undefined,
  pull: (repo, input) => {
    if (input.expected_branch !== repo.branch) return "Текущая ветка отличается от подтверждённой";
    repo.behind = 0;
    return undefined;
  },
  push: (repo, input) => {
    if (input.branch !== repo.branch) return "Текущая ветка отличается от подтверждённой";
    repo.ahead = 0;
    repo.upstream = `origin/${String(input.branch)}`;
    return undefined;
  },
  switch: (repo, input) => {
    if (repo.files.length) return "Сохрани изменения в рабочем дереве перед операцией";
    repo.branch = String(input.branch);
    return undefined;
  },
  branch_create: (repo, input) => {
    repo.local.push({ name: String(input.branch), hash: "f".repeat(40) });
    return undefined;
  },
  branch_delete: (repo, input) => {
    const merged = repo.merged[String(input.base)] ?? [];
    const branch = repo.local.find((item) => item.name === input.branch);
    if (!branch || !merged.includes(branch.name) || branch.hash !== input.expected_hash) {
      return "Ветка изменилась или не входит в список кандидатов";
    }
    repo.local = repo.local.filter((item) => item !== branch);
    repo.merged[String(input.base)] = merged.filter((name) => name !== branch.name);
    return undefined;
  },
  stash_create: (repo, input) => {
    repo.stashes.unshift({ hash: crypto.randomUUID(), subject: String(input.message ?? "WIP") });
    repo.files = [];
    return undefined;
  },
  stash_apply: () => undefined,
  stash_pop: (repo, input) => {
    repo.stashes.splice(Number(input.index), 1);
    return undefined;
  },
  stash_drop: (repo, input) => {
    // Как Worker: номер записи сверяется с подтверждённым хешем
    if (repo.stashes[Number(input.index)]?.hash !== input.expected_hash) {
      return "Запись stash изменилась, обнови список";
    }
    repo.stashes.splice(Number(input.index), 1);
    return undefined;
  },
};

function registerGitHandlers() {
  workerHandlers.set("git_status", (input) => ({ result: repoState(repoOf(input)) }));
  workerHandlers.set("git_branches", (input) => {
    const repo = repoOf(input);
    if (typeof input.base === "string") {
      const merged = repo.merged[input.base] ?? [];
      const branches = repo.local
        .filter((item) => merged.includes(item.name))
        .map((item) => ({ ...item, current: false, remote: false }));
      return { result: { branches, truncated: false } };
    }
    const branches = [
      ...repo.local.map((item) => ({ ...item, current: item.name === repo.branch, remote: false })),
      ...repo.remote.map((name) => ({ name, hash: "0".repeat(40), current: false, remote: true })),
    ];
    return { result: { branches, truncated: false } };
  });
  workerHandlers.set("git_stashes", (input) => ({
    result: {
      entries: repoOf(input).stashes.map((item, index) => ({ index, ...item })),
      truncated: false,
    },
  }));
  workerHandlers.set("git_write", (input) => {
    const repo = repoOf(input);
    const action = String(input.action);
    const error = GIT_WRITES[action]?.(repo, input);
    if (error) return { error };
    return { result: { action, outcome: "completed", state: repoState(repo) } };
  });
}

registerGitHandlers();
