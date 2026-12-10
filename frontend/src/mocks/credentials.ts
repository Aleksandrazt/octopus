import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

/** Запись в формате ответа Credentials Service вместе со значением, которое отдаёт reveal */
export interface MockSecret {
  id_: string;
  name: string;
  kind: string;
  key: string | null;
  username: string | null;
  url: string | null;
  notes: string | null;
  allowed_services: string[];
  created_at: string;
  updated_at: string;
  value: string;
}

const DAY_MS = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();

export function mockSecret(
  fields: Partial<MockSecret> & Pick<MockSecret, "name" | "kind" | "value">,
): MockSecret {
  return {
    id_: crypto.randomUUID(),
    key: null,
    username: null,
    url: null,
    notes: null,
    allowed_services: [],
    created_at: daysAgo(30),
    updated_at: daysAgo(2),
    ...fields,
  };
}

function demoSecrets(): MockSecret[] {
  return [
    mockSecret({
      name: "GitHub",
      kind: "password",
      username: "demo",
      url: "https://github.com",
      value: "gh-pass-2026!",
    }),
    mockSecret({
      name: "OpenAI",
      kind: "api_key",
      key: "openai.api_key",
      url: "https://platform.openai.com",
      value: "sk-proj-demo-123456",
      allowed_services: ["publications"],
      notes: "Ключ для AI-проверки публикаций",
    }),
    mockSecret({
      name: "DeepSeek",
      kind: "api_key",
      key: "deepseek.api_key",
      value: "ds-demo-key",
      allowed_services: ["publications"],
    }),
    mockSecret({
      name: "Telegram session",
      kind: "session",
      key: "telegram.session",
      value: "1BVtsOJ4Bu…",
      allowed_services: ["publications"],
      updated_at: daysAgo(10),
    }),
    mockSecret({
      name: "Битрикс24 вебхук",
      kind: "token",
      url: "https://example.bitrix24.ru",
      value: "b24-webhook-token",
    }),
    mockSecret({
      name: "Wi-Fi дома",
      kind: "note",
      value: "Сеть: Home_5G\nПароль: correct-horse",
      notes: "Роутер в прихожей",
    }),
    mockSecret({
      name: "Docker Hub",
      kind: "password",
      username: "conductor-bot",
      url: "https://hub.docker.com",
      value: "dh-secret",
    }),
  ];
}

const store = new Map<string, MockSecret>();

/** Заменить содержимое хранилища; без аргумента — демонстрационные записи */
export function resetSecrets(secrets: ReadonlyArray<MockSecret> = demoSecrets()): void {
  store.clear();
  secrets.forEach((secret) => store.set(secret.id_, secret));
}

resetSecrets();

function metadata({ value: _value, ...rest }: MockSecret) {
  return rest;
}

function matches(item: MockSecret, search: string | null, kind: string | null): boolean {
  const text = [item.name, item.username, item.url].join(" ").toLowerCase();
  return (!search || text.includes(search.toLowerCase())) && (!kind || item.kind === kind);
}

const notFound = () => HttpResponse.json({ detail: "Запись не найдена" }, { status: 404 });

const url = (path: string) => apiUrl(`/credentials${path}`);

/** Поддельный Credentials API; форматы ответов совпадают с services/credentials/main.py */
export const credentialsHandlers = [
  http.get(url(""), ({ request }) => {
    const params = new URL(request.url).searchParams;
    const items = [...store.values()]
      .filter((item) => matches(item, params.get("search"), params.get("kind")))
      .sort((a, b) => a.name.localeCompare(b.name, "ru"))
      .map(metadata);
    return HttpResponse.json({ items, next_cursor: null });
  }),
  http.get(url("/:id"), ({ params }) => {
    const item = store.get(String(params.id));
    return item ? HttpResponse.json(metadata(item)) : notFound();
  }),
  http.post(url(""), async ({ request }) => {
    const body = (await request.json()) as Pick<MockSecret, "name" | "kind" | "value">;
    const now = new Date().toISOString();
    const created = mockSecret({ ...body, created_at: now, updated_at: now });
    store.set(created.id_, created);
    return HttpResponse.json({ id: created.id_ }, { status: 201 });
  }),
  http.patch(url("/:id"), async ({ params, request }) => {
    const item = store.get(String(params.id));
    if (!item) {
      return notFound();
    }
    const changes = (await request.json()) as Partial<MockSecret>;
    store.set(item.id_, { ...item, ...changes, updated_at: new Date().toISOString() });
    return HttpResponse.json({ status: "ok" });
  }),
  http.post(url("/:id/reveal"), ({ params }) => {
    const item = store.get(String(params.id));
    return item ? HttpResponse.json({ value: item.value }) : notFound();
  }),
  http.post(url("/bulk-delete"), async ({ request }) => {
    const ids = (await request.json()) as string[];
    const deleted = ids.filter((id) => store.delete(id)).length;
    return HttpResponse.json({ deleted });
  }),
];
