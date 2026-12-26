import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

/** Пароль, который поддельный экспортер считает верным для любого архива */
export const EXPORTER_PASSPHRASE = "correct horse battery";

const SOURCE_ARCHIVE = "octopus-export-20261201-080000.cexp";

interface MockFile {
  name: string;
  kind: "archive" | "installer";
  size: number;
  modified: string;
}

interface MockJob {
  id: string;
  kind: string;
  title: string;
  status: "queued" | "running" | "succeeded" | "failed";
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  error: string | null;
  archive?: string | null;
  manifest?: unknown;
  report?: unknown;
  installer?: unknown;
}

/** Что ушло в задания, без паролей: тесты проверяют выбор блоков и режим импорта */
export const exporterRequests: Array<Record<string, unknown>> = [];

const files: MockFile[] = [];
const jobs: MockJob[] = [];
let sequence = 0;

const blocks = [
  { name: "credentials", installed: true, files: false },
  { name: "diary", installed: true, files: true },
  { name: "tracker", installed: true, files: true },
  { name: "wishlist", installed: false, files: false },
  { name: "museum", installed: true, files: true },
  { name: "roadmap", installed: true, files: true },
];

function manifest() {
  return {
    created_at: "2026-12-01T08:00:00+00:00",
    postgres_version: "18.1",
    blocks: [
      { name: "diary", revision: "0007", tables: 4, rows: 120, files: 35 },
      { name: "tracker", revision: "0012", tables: 9, rows: 410, files: 80 },
      { name: "wishlist", revision: "0002", tables: 1, rows: 12, files: null },
    ],
  };
}

function report(dryRun: boolean, names: string[]) {
  return {
    dry_run: dryRun,
    manifest: manifest(),
    restart: [],
    blocks: names.map((name) => ({
      name,
      status: "imported",
      reasons: [],
      warnings: [],
      tables: [
        {
          name: "entries",
          offered: 120,
          inserted: 20,
          skipped: 93,
          matched: 3,
          ambiguous: 0,
          updated: 7,
          kept: 2,
        },
      ],
      files: { copied: 5, identical: 30, conflicts: ["2026/snow.png"], replaced: 0 },
    })),
  };
}

export function resetExporter() {
  exporterRequests.length = 0;
  jobs.length = 0;
  sequence = 0;
  files.splice(0, files.length, {
    name: SOURCE_ARCHIVE,
    kind: "archive",
    size: 52_428_800,
    modified: "2026-12-01T08:00:00Z",
  });
}

resetExporter();

function finish(job: MockJob, body: Record<string, unknown>): MockJob {
  const passphrase = body.passphrase;
  if (passphrase !== undefined && passphrase !== EXPORTER_PASSPHRASE) {
    return { ...job, status: "failed", error: "Пароль не подходит к этому архиву" };
  }
  const now = new Date().toISOString();
  const completed: MockJob = { ...job, status: "succeeded", started_at: now, finished_at: now };
  if (body.kind === "export") {
    const name = `octopus-export-20261217-12000${sequence}.cexp`;
    files.unshift({ name, kind: "archive", size: 1_048_576, modified: now });
    return { ...completed, archive: name, manifest: manifest() };
  }
  if (body.kind === "inspect") {
    return { ...completed, manifest: manifest() };
  }
  if (body.kind === "import") {
    return { ...completed, report: report(body.dry_run === true, body.blocks as string[]) };
  }
  const name = `octopus-installer-20261217-12000${sequence}-a8c9a0d.zip`;
  files.unshift({ name, kind: "installer", size: 9_437_184, modified: now });
  const data = (body.archive as string | null) ?? null;
  return { ...completed, installer: { name, commit: "a8c9a0d", changes: [], data } };
}

const TITLES: Record<string, string> = {
  export: "Выгрузка всех блоков",
  inspect: "Проверка архива",
  import: "Импорт архива",
  installer: "Сборка установщика",
};

export const exporterHandlers = [
  http.get(apiUrl("/exporter/blocks"), () => HttpResponse.json(blocks)),
  http.get(apiUrl("/exporter/files"), () => HttpResponse.json(files)),
  http.post(apiUrl("/exporter/files"), async ({ request }) => {
    const name = new URL(request.url).searchParams.get("name") ?? "архив.cexp";
    const size = (await request.arrayBuffer()).byteLength;
    const stored: MockFile = {
      name: name.startsWith("octopus-export-") ? name : "octopus-export-20261217-110000.cexp",
      kind: "archive",
      size,
      modified: new Date().toISOString(),
    };
    files.unshift(stored);
    return HttpResponse.json(stored, { status: 201 });
  }),
  http.delete(apiUrl("/exporter/files/:name"), ({ params }) => {
    const index = files.findIndex((file) => file.name === params.name);
    if (index < 0) {
      return HttpResponse.json({ detail: "Нет файла" }, { status: 404 });
    }
    files.splice(index, 1);
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(apiUrl("/exporter/installer"), () =>
    HttpResponse.json({
      available: true,
      commit: "a8c9a0d",
      changes: ["?? notes.md"],
      error: null,
    }),
  ),
  http.get(apiUrl("/exporter/jobs"), () => HttpResponse.json(jobs)),
  http.get(apiUrl("/exporter/jobs/:id"), ({ params }) => {
    const job = jobs.find((item) => item.id === params.id);
    return job
      ? HttpResponse.json(job)
      : HttpResponse.json({ detail: "Нет задания" }, { status: 404 });
  }),
  http.post(apiUrl("/exporter/jobs"), async ({ request }) => {
    const body = (await request.json()) as Record<string, unknown>;
    const { passphrase: _secret, ...visible } = body;
    exporterRequests.push(visible);
    sequence += 1;
    const queued: MockJob = {
      id: `00000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
      kind: String(body.kind),
      title: TITLES[String(body.kind)] ?? String(body.kind),
      status: "running",
      created_at: new Date().toISOString(),
      started_at: null,
      finished_at: null,
      error: null,
    };
    // Задание выполняется «сразу»: ответ показывает его идущим, следующий опрос — готовым
    jobs.unshift(finish(queued, body));
    return HttpResponse.json(queued, { status: 202 });
  }),
];
