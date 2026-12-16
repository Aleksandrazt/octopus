import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

/** Запись в формате ответа Credentials Service вместе со значением, которое отдаёт reveal */
export interface MockSecret {
  id_: string;
  name: string;
  kind: string;
  key: string | null;
  group: string | null;
  source: string | null;
  username: string | null;
  url: string | null;
  notes: string | null;
  fields: { name: string; value: string }[];
  allowed_services: string[];
  created_at: string;
  updated_at: string;
  value: string;
}

const DAY_MS = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();

export function mockSecret(
  fields: Partial<MockSecret> & Pick<MockSecret, "name" | "kind">,
): MockSecret {
  return {
    id_: crypto.randomUUID(),
    // Ссылка хранится без значения, reveal отдаёт пустую строку, как сервис
    value: "",
    key: null,
    group: null,
    source: null,
    username: null,
    url: null,
    notes: null,
    fields: [],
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
      group: "Разработка",
      username: "demo",
      url: "https://github.com",
      value: "gh-pass-2026!",
    }),
    mockSecret({
      name: "OpenAI",
      kind: "api_key",
      group: "Публикации",
      source: "Кабинет platform.openai.com",
      key: "openai.api_key",
      url: "https://platform.openai.com",
      value: "sk-proj-demo-123456",
      allowed_services: ["publications"],
      notes: "Ключ для AI-проверки публикаций",
    }),
    mockSecret({
      name: "DeepSeek",
      kind: "api_key",
      group: "Публикации",
      url: "https://api.deepseek.com",
      fields: [
        { name: "Модель", value: "deepseek-flash" },
        { name: "Профиль API", value: "Стандартный, совместимый с OpenAI" },
        { name: "Уровень рассуждения", value: "Высокий" },
        { name: "Размер контекстного окна", value: "1048577" },
        { name: "Максимум токенов ответа", value: "65536" },
      ],
      key: "deepseek.api_key",
      value: "ds-demo-key",
      allowed_services: ["publications"],
    }),
    mockSecret({
      name: "Telegram session",
      kind: "session",
      group: "Публикации",
      key: "telegram.session",
      value: "1BVtsOJ4Bu…",
      allowed_services: ["publications"],
      updated_at: daysAgo(10),
    }),
    mockSecret({
      name: "Битрикс24 вебхук",
      kind: "webhook",
      group: "Битрикс24",
      source: "Выдал администратор портала",
      value: "https://example.bitrix24.ru/rest/1/b24-webhook-token/",
      fields: [{ name: "Метод", value: "POST" }],
    }),
    mockSecret({
      name: "Wi-Fi дома",
      kind: "note",
      value: "Сеть: Home_5G\nПароль: correct-horse",
      notes: "Роутер в прихожей",
    }),
    mockSecret({
      name: "Тестовый сервер",
      kind: "server",
      group: "Разработка",
      username: "deploy",
      value: "server-root-pass",
      fields: [
        { name: "Строка подключения", value: "ssh -p 2763 deploy@203.0.113.10" },
        { name: "Хост", value: "203.0.113.10" },
        { name: "Порт", value: "2763" },
      ],
    }),
    mockSecret({
      name: "Docker Hub",
      kind: "password",
      group: "Разработка",
      username: "conductor-bot",
      url: "https://hub.docker.com",
      value: "dh-secret",
    }),
    mockSecret({
      name: "Вики команды",
      kind: "link",
      group: "Разработка",
      url: "https://wiki.example.com",
      notes: "Регламенты и онбординг",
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

function matches(item: MockSecret, params: URLSearchParams): boolean {
  const search = params.get("search");
  const kind = params.get("kind");
  const group = params.get("group");
  const text = [item.name, item.username, item.url, item.source, JSON.stringify(item.fields)]
    .join(" ")
    .toLowerCase();
  return (
    (!search || text.includes(search.toLowerCase())) &&
    (!kind || item.kind === kind) &&
    (!group || item.group === group)
  );
}

function groups() {
  const counts = new Map<string, number>();
  for (const { group } of store.values()) {
    if (group) {
      counts.set(group, (counts.get(group) ?? 0) + 1);
    }
  }
  return [...counts]
    .sort(([a], [b]) => a.localeCompare(b, "ru"))
    .map(([name, count]) => ({ name, count }));
}

/** У ссылки в файле экспорта значение null */
type ImportedSecret = Omit<MockSecret, "id_" | "created_at" | "updated_at" | "value"> & {
  value: string | null;
};

/** Та же замена совпавших записей, что у POST /credentials/import */
function importSecrets(items: ReadonlyArray<ImportedSecret>) {
  let created = 0;
  let updated = 0;
  const now = new Date().toISOString();
  // Каждая запись заменяется не больше одного раза, как skip в репозитории
  const handled = new Set<string>();
  for (const { value, ...item } of items) {
    const record = { ...item, value: value ?? "" };
    const existing = [...store.values()].find(
      (secret) =>
        !handled.has(secret.id_) &&
        (item.key
          ? secret.key === item.key
          : !secret.key && secret.name === item.name && secret.group === item.group),
    );
    if (existing) {
      store.set(existing.id_, { ...existing, ...record, updated_at: now });
      handled.add(existing.id_);
      updated += 1;
    } else {
      const secret = mockSecret({ ...record, created_at: now, updated_at: now });
      store.set(secret.id_, secret);
      handled.add(secret.id_);
      created += 1;
    }
  }
  return { created, updated };
}

const notFound = () => HttpResponse.json({ detail: "Запись не найдена" }, { status: 404 });

const url = (path: string) => apiUrl(`/credentials${path}`);

/** Поддельный Credentials API; форматы ответов совпадают с services/credentials/main.py */
export const credentialsHandlers = [
  http.get(url(""), ({ request }) => {
    const params = new URL(request.url).searchParams;
    const items = [...store.values()]
      .filter((item) => matches(item, params))
      .sort((a, b) => a.name.localeCompare(b.name, "ru"))
      .map(metadata);
    return HttpResponse.json({ items, next_cursor: null });
  }),
  // Постоянные пути объявлены раньше /:id, как в Gateway
  http.get(url("/groups"), () => HttpResponse.json(groups())),
  http.get(url("/export"), () =>
    HttpResponse.json({
      format: "conductor.credentials",
      version: 1,
      exported_at: new Date().toISOString(),
      items: [...store.values()].map(
        ({ id_: _id, created_at: _created, updated_at: _updated, ...item }) => ({
          ...item,
          value: item.kind === "link" ? null : item.value,
        }),
      ),
    }),
  ),
  http.post(url("/import"), async ({ request }) => {
    const body = (await request.json()) as { items: ImportedSecret[] };
    return HttpResponse.json(importSecrets(body.items));
  }),
  http.get(url("/:id"), ({ params }) => {
    const item = store.get(String(params.id));
    return item ? HttpResponse.json(metadata(item)) : notFound();
  }),
  http.post(url(""), async ({ request }) => {
    const body = (await request.json()) as Pick<MockSecret, "name" | "kind"> &
      Partial<Pick<MockSecret, "value">>;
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
