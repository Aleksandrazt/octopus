import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { gateway } from "@/api/gateway";
import { mockSecret, resetSecrets } from "@/mocks/credentials";
import { server } from "@/test/server";

import { CredentialsApi, toPayload, type SecretChanges } from "./api";

const api = new CredentialsApi(gateway);

const draft: SecretChanges = {
  name: "GitHub",
  kind: "password",
  group: "Работа",
  source: null,
  username: null,
  url: null,
  notes: null,
  fields: [{ name: "Модель", value: "gpt" }],
  key: null,
  allowedServices: ["publications"],
};

describe("CredentialsApi", () => {
  it("переводит id_ и даты сервиса в поля приложения", async () => {
    const stored = mockSecret({
      name: "GitHub",
      kind: "password",
      value: "x",
      created_at: "2026-01-02T10:00:00.123456+00:00",
      updated_at: "2026-01-03T10:00:00Z",
    });
    resetSecrets([stored]);

    const page = await api.list({});

    expect(page.nextCursor).toBeNull();
    expect(page.items).toEqual([
      expect.objectContaining({
        id: stored.id_,
        allowedServices: [],
        createdAt: new Date("2026-01-02T10:00:00.123Z"),
        updatedAt: new Date("2026-01-03T10:00:00Z"),
      }),
    ]);
  });

  it("запрашивает список по имени и не отправляет пустой поиск", async () => {
    let query: URLSearchParams | undefined;
    server.use(
      http.get("/api/credentials", ({ request }) => {
        query = new URL(request.url).searchParams;
        return HttpResponse.json({ items: [], next_cursor: null });
      }),
    );

    await api.list({ search: "", kind: "token", group: "Работа" }, "cursor-1");

    expect(Object.fromEntries(query ?? [])).toEqual({
      kind: "token",
      group: "Работа",
      cursor: "cursor-1",
      limit: "50",
      sort_by: "name",
    });
  });

  it("принимает служебный статус в ответ на изменение", async () => {
    const [stored] = [mockSecret({ name: "Старое", kind: "token", value: "v" })];
    resetSecrets([stored]);

    await expect(api.update(stored.id_, { ...draft, value: "" })).resolves.toBeUndefined();
    await expect(api.read(stored.id_)).resolves.toMatchObject({ name: "GitHub" });
  });
});

describe("группы, экспорт и импорт", () => {
  it("считает записи в группах", async () => {
    resetSecrets([
      mockSecret({ name: "A", kind: "note", value: "1", group: "Дом" }),
      mockSecret({ name: "B", kind: "note", value: "2", group: "Дом" }),
      mockSecret({ name: "C", kind: "note", value: "3" }),
    ]);

    await expect(api.groups()).resolves.toEqual([{ name: "Дом", count: 2 }]);
  });

  it("выгружает записи со значениями и загружает их обратно", async () => {
    resetSecrets([mockSecret({ name: "A", kind: "token", value: "v1", group: "Дом" })]);

    const file = await api.exportAll();
    expect(file.items).toEqual([expect.objectContaining({ name: "A", value: "v1", group: "Дом" })]);

    const changed = { ...file, items: file.items.map((item) => ({ ...item, value: "v2" })) };
    await expect(api.importFile(changed)).resolves.toEqual({ created: 0, updated: 1 });
    const { items } = await api.list({});
    await expect(api.reveal(items[0]?.id ?? "")).resolves.toBe("v2");
  });
});

describe("toPayload", () => {
  it("не отправляет пустое значение, чтобы сервис сохранил прежнее", () => {
    expect(toPayload({ ...draft, value: "" })).not.toHaveProperty("value");
  });

  it("переводит поля в формат сервиса", () => {
    expect(toPayload({ ...draft, value: "secret" })).toEqual({
      name: "GitHub",
      kind: "password",
      group: "Работа",
      source: null,
      username: null,
      url: null,
      notes: null,
      fields: [{ name: "Модель", value: "gpt" }],
      key: null,
      allowed_services: ["publications"],
      value: "secret",
    });
  });
});
