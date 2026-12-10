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
  username: null,
  url: null,
  notes: null,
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

    await api.list({ search: "", kind: "token" }, "cursor-1");

    expect(Object.fromEntries(query ?? [])).toEqual({
      kind: "token",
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

describe("toPayload", () => {
  it("не отправляет пустое значение, чтобы сервис сохранил прежнее", () => {
    expect(toPayload({ ...draft, value: "" })).not.toHaveProperty("value");
  });

  it("переводит поля в формат сервиса", () => {
    expect(toPayload({ ...draft, value: "secret" })).toEqual({
      name: "GitHub",
      kind: "password",
      username: null,
      url: null,
      notes: null,
      key: null,
      allowed_services: ["publications"],
      value: "secret",
    });
  });
});
