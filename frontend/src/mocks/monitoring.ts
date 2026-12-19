import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

const STARTED_AT = "2026-12-18T08:00:00Z";

function snapshot(service: string, errors = 0) {
  return {
    service,
    started_at: STARTED_AT,
    uptime_seconds: 7_380,
    memory_bytes: 96 * 1024 * 1024,
    peak_memory_bytes: 128 * 1024 * 1024,
    cpu_percent: 1.5,
    threads: 4,
    requests_total: 120,
    errors_total: errors,
    warnings_total: 2,
    requests_last_minute: 6,
    average_ms: 18.4,
    p95_ms: 75,
  };
}

const entry = (
  at: string,
  level: "info" | "warning" | "error",
  text: string,
  request?: { method: string; path: string; status: number; duration_ms: number },
) => ({
  at,
  level,
  kind: request ? "request" : "event",
  text,
  method: request?.method ?? null,
  path: request?.path ?? null,
  status: request?.status ?? null,
  duration_ms: request?.duration_ms ?? null,
});

/** Журналы сервисов, сначала новые */
const LOGS: Record<string, ReturnType<typeof entry>[]> = {
  gateway: [
    entry("2026-12-18T10:05:00Z", "error", "GET /notes/broken → 502 · 31 мс", {
      method: "GET",
      path: "/notes/broken",
      status: 502,
      duration_ms: 31,
    }),
    entry(
      "2026-12-18T10:04:30Z",
      "info",
      "GET /notes?search=%D0%9C%D0%B5%D1%85%E0%A4 → 200 · 9 мс",
      {
        method: "GET",
        path: "/notes?search=%D0%9C%D0%B5%D1%85%E0%A4",
        status: 200,
        duration_ms: 9,
      },
    ),
    entry("2026-12-18T10:04:00Z", "info", "GET /roadmap → 200 · 12 мс", {
      method: "GET",
      path: "/roadmap",
      status: 200,
      duration_ms: 12,
    }),
  ],
  telegram: [
    entry("2026-12-18T10:03:00Z", "info", "Команда /today"),
    entry("2026-12-18T10:02:00Z", "warning", "Пользователь 2002 в личном чате: проигнорирован"),
  ],
};

const RANK = { info: 0, warning: 1, error: 2 } as const;

export const monitoringHandlers = [
  http.get(apiUrl("/monitoring/services"), () =>
    HttpResponse.json([
      { service: "gateway", snapshot: snapshot("gateway", 1), error: null },
      { service: "notes", snapshot: snapshot("notes"), error: null },
      { service: "telegram", snapshot: snapshot("telegram"), error: null },
      { service: "task-manager", snapshot: snapshot("task-manager"), error: null },
      { service: "execution-worker", snapshot: null, error: "Сервис недоступен" },
    ]),
  ),
  http.get(apiUrl("/monitoring/services/:service/log"), ({ params, request }) => {
    const search = new URL(request.url).searchParams;
    const kind = search.get("kind");
    const level = search.get("level") as keyof typeof RANK | null;
    const query = (search.get("query") ?? "").toLowerCase();
    const entries = (LOGS[String(params.service)] ?? []).filter(
      (item) =>
        (!kind || item.kind === kind) &&
        (!level || RANK[item.level] >= RANK[level]) &&
        item.text.toLowerCase().includes(query),
    );
    return HttpResponse.json(entries);
  }),
];
