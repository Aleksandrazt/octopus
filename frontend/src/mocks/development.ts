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
  /** Роли владельца вебхука, по которым задача попадает в выборку */
  roles: string[];
}

export interface MockComment {
  id: number;
  author_id: number | null;
  author_name: string;
  created_at: string | null;
  text: string;
}

export interface MockProject {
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
      description:
        "Нужен [b]экспорт[/b] отчёта.\n[list][*]Колонки как на экране[*]Фильтры сохраняются[/list]\nМакет: [url=https://example.com/mock]ссылка[/url]",
    }),
    mockTask({
      id: 102,
      title: "Поправить вёрстку формы",
      deadline: fromNow(30),
      group_id: SITE.id,
      group: SITE,
    }),
    mockTask({
      id: 103,
      title: "Логи запросов к API",
      group_id: BACKEND.id,
      group: BACKEND,
      deadline: fromNow(4),
    }),
    mockTask({ id: 104, title: "Обновить зависимости", priority: 0 }),
    mockTask({ id: 105, title: "Ревью миграций", status: 2, group_id: BACKEND.id, group: BACKEND }),
    mockTask({ id: 106, title: "Закрытая задача", status: 5, group_id: SITE.id, group: SITE }),
    mockTask({
      id: 107,
      title: "Проверить отчёт коллеги",
      roles: ["auditor"],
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
      },
      {
        id: 502,
        author_id: ME.id,
        author_name: ME.name,
        created_at: fromNow(-47),
        text: "Ок, сделаю",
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
/** Принятые запуски: UUID и тело запроса */
export const startedRuns: { id: string; body: unknown }[] = [];

/** Возвращает демо-данные раздела; тесты передают свои задачи и репозитории */
export function resetDevelopment(options: { tasks?: MockTask[]; projects?: MockProject[] } = {}) {
  tasks = options.tasks ?? demoTasks();
  comments = demoComments();
  projects = options.projects ?? demoProjects();
  startedRuns.length = 0;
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

const publicTask = ({ roles: _roles, ...task }: MockTask) => task;
const notFound = (detail: string) => HttpResponse.json({ detail }, { status: 404 });

export const developmentHandlers = [
  http.get(apiUrl("/bitrix/tasks/board"), ({ request }) => {
    const params = new URL(request.url).searchParams;
    const role = params.get("role") ?? "responsible";
    const statuses = params.getAll("status").map(Number);
    const items = tasks.filter(
      (task) => task.roles.includes(role) && (!statuses.length || statuses.includes(task.status)),
    );
    return HttpResponse.json({
      items: items.map(publicTask),
      groups: groupSummary(items),
      truncated: false,
    });
  }),
  http.get(apiUrl("/bitrix/tasks/:id/comments"), ({ params }) => {
    const id = Number(params.id);
    if (!tasks.some((task) => task.id === id)) return notFound("Задача Битрикс24 не найдена");
    return HttpResponse.json({ items: comments[id] ?? [] });
  }),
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
  http.put(apiUrl("/development/runs/:runId"), async ({ params, request }) => {
    const runId = String(params.runId);
    const body = (await request.json()) as { project_id: string; bitrix_task_id: number };
    startedRuns.push({ id: runId, body });
    const task = tasks.find((item) => item.id === body.bitrix_task_id);
    runs.push(
      mockRun({
        run_id: runId,
        project_id: body.project_id,
        bitrix_task_id: body.bitrix_task_id,
        title: task?.title ?? "",
        created_at: new Date().toISOString(),
        status: "running",
        step: "implementation",
        step_index: 0,
        completed: {},
        pause: undefined,
      }),
    );
    return HttpResponse.json({ run_id: runId }, { status: 202 });
  }),
];

/** Запуск в формате ответа Workflow (RunResponse) вместе с данными журнала */
export interface MockRun {
  run_id: string;
  created_at: string;
  status: string;
  step: string;
  task_id: string | null;
  completed: Record<string, { task_id: string; result: unknown }>;
  error: string | null;
  step_index: number;
  pause?: string;
  merge?: Record<string, unknown>;
  project_id: string;
  bitrix_task_id: number;
  title: string;
  /** Что отправлено в запуск: решения, замечания, ссылки PR */
  log: string[];
}

const completedStep = (result: unknown) => ({ task_id: crypto.randomUUID(), result });

export function mockRun(fields: Partial<MockRun> & Pick<MockRun, "project_id">): MockRun {
  return {
    run_id: crypto.randomUUID(),
    created_at: fromNow(-2),
    status: "waiting_for_input",
    step: "review",
    task_id: null,
    completed: {
      implementation: completedStep({
        title: "Экспорт отчёта в Excel",
        summary: "Добавлен экспорт отчёта",
        branch: "conductor/run-1",
        worktree: ".git/conductor-runs/1",
      }),
      review: completedStep({
        review: "OK",
        check_exit_codes: [0, 0],
        attempts: 1,
        manual_test: "Открой отчёт и нажми «Экспорт»",
      }),
    },
    error: null,
    step_index: 1,
    pause: "development_review",
    bitrix_task_id: 101,
    title: "Экспорт отчёта в Excel",
    log: [],
    ...fields,
  };
}

let runs: MockRun[] = [];

/** Состояние env: наборы со значениями и содержимое файлов .env по репозиториям */
export interface MockEnvSet {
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

export function envKeysOf(content: string): string[] {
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

function defaultWorkerHandlers(): Map<string, WorkerHandler> {
  return new Map<string, WorkerHandler>([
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

/** Сбрасывает запуски, наборы env, задачи Worker и репозитории Git */
export function resetDevelopmentWorkspace(
  options: { runs?: MockRun[]; envSets?: MockEnvSet[] } = {},
) {
  runs = options.runs ?? [];
  envSets = options.envSets ?? [];
  resetWorker();
  repos.clear();
  registerGitHandlers();
}

resetWorker();

const runSummary = (run: MockRun) => ({
  run_id: run.run_id,
  created_at: run.created_at,
  status: run.status,
  step: run.step,
  project_id: run.project_id,
  bitrix_task_id: run.bitrix_task_id,
  title: run.title,
});

const publicRun = ({ log: _log, created_at: _created, ...run }: MockRun) => run;
const findRun = (id: unknown) => runs.find((run) => run.run_id === id);

export const developmentExtraHandlers = [
  http.get(apiUrl("/development/runs"), ({ request }) => {
    const params = new URL(request.url).searchParams;
    const statuses = params.getAll("status");
    const projectId = params.get("project_id");
    const taskId = params.get("bitrix_task_id");
    const items = runs.filter(
      (run) =>
        (!statuses.length || statuses.includes(run.status)) &&
        (!projectId || run.project_id === projectId) &&
        (!taskId || run.bitrix_task_id === Number(taskId)),
    );
    return HttpResponse.json(items.map(runSummary));
  }),
  http.get(apiUrl("/runs/:runId"), ({ params }) => {
    const run = findRun(params.runId);
    return run ? HttpResponse.json(publicRun(run)) : notFound("Запуск не найден");
  }),
  http.put(apiUrl("/runs/:runId/decision"), async ({ params, request }) => {
    const run = findRun(params.runId);
    if (!run) return notFound("Запуск не найден");
    const { decision } = (await request.json()) as { decision: string };
    if (run.status !== "waiting_for_input") {
      return HttpResponse.json({ detail: "Запуск не ожидает решения" }, { status: 409 });
    }
    run.log.push(`decision:${decision}`);
    delete run.pause;
    if (decision === "cancel") {
      run.status = "cancelled";
    } else if (decision === "approve") {
      run.status = "succeeded";
      run.step = "drafts";
      run.completed.drafts = completedStep({
        message: "Добавлен экспорт отчёта",
        description: "## Зачем\nЭкспорт отчёта",
        branch: "conductor/run-1",
      });
    } else {
      run.status = "running";
    }
    return HttpResponse.json(publicRun(run));
  }),
  http.put(apiUrl("/development/runs/:runId/review/:requestId"), async ({ params, request }) => {
    const run = findRun(params.runId);
    if (!run) return notFound("Запуск не найден");
    const body = (await request.json()) as { feedback?: string };
    run.log.push(`review:${String(params.requestId)}:${body.feedback ?? ""}`);
    run.status = "running";
    delete run.pause;
    run.error = null;
    return HttpResponse.json({ id: crypto.randomUUID() }, { status: 202 });
  }),
  http.post(apiUrl("/development/runs/:runId/completion"), async ({ params, request }) => {
    const run = findRun(params.runId);
    if (!run) return notFound("Запуск не найден");
    const { pull_request_url: url } = (await request.json()) as { pull_request_url: string };
    run.log.push(`completion:${url}`);
    return HttpResponse.json({ description: `Готово, PR: ${url}` });
  }),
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
export interface MockRepo {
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
