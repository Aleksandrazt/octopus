import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { z, ZodError } from "zod";

import { server } from "@/test/server";

import { GatewayUnavailableError, HttpClient, HttpError } from "./http";
import { shouldRetry } from "./queryClient";

const client = new HttpClient("/api");
const echoUrl = "/api/echo";
const anySchema = z.unknown();

describe("HttpClient", () => {
  it("добавляет параметры запроса и пропускает неопределённые", async () => {
    let received = "";
    server.use(
      http.get(echoUrl, ({ request }) => {
        received = new URL(request.url).search;
        return HttpResponse.json({});
      }),
    );

    await client.get("/echo", anySchema, {
      query: { search: "git", kind: undefined, limit: 5, status: [2, 3], role: [] },
    });

    expect(received).toBe("?search=git&limit=5&status=2&status=3");
  });

  it("отправляет тело JSON и проверяет ответ схемой", async () => {
    server.use(
      http.post(echoUrl, async ({ request }) => HttpResponse.json({ got: await request.json() })),
    );

    const result = await client.post("/echo", z.object({ got: z.array(z.string()) }), {
      body: ["a"],
    });

    expect(result).toEqual({ got: ["a"] });
  });

  it("отправляет FormData как multipart без JSON-заголовка", async () => {
    server.use(
      http.post(echoUrl, async ({ request }) => {
        const form = await request.formData();
        return HttpResponse.json({
          type: request.headers.get("content-type"),
          caption: form.get("caption"),
        });
      }),
    );
    const form = new FormData();
    form.set("caption", "Сад");

    const result = await client.post("/echo", z.object({ type: z.string(), caption: z.string() }), {
      body: form,
    });

    expect(result.caption).toBe("Сад");
    expect(result.type).toMatch(/^multipart\/form-data; boundary=/);
  });

  it("берёт текст ошибки из строкового detail", async () => {
    server.use(
      http.get(echoUrl, () => HttpResponse.json({ detail: "Нет записи" }, { status: 404 })),
    );

    const error = await client.get("/echo", anySchema).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(HttpError);
    expect(error).toMatchObject({ status: 404, message: "Нет записи", retryable: false });
  });

  it("собирает текст ошибки проверки FastAPI из списка detail", async () => {
    server.use(
      http.get(echoUrl, () =>
        HttpResponse.json(
          { detail: [{ msg: "Поле name" }, { msg: "Поле kind" }] },
          { status: 422 },
        ),
      ),
    );

    await expect(client.get("/echo", anySchema)).rejects.toThrow("Поле name; Поле kind");
  });

  it.each([
    [500, "Ошибка 500"],
    [502, "Gateway недоступен. Проверь, что стенд запущен"],
    [504, "Истекло время ожидания ответа"],
  ])("для ответа %i без detail подставляет «%s»", async (status, message) => {
    server.use(http.get(echoUrl, () => new HttpResponse("upstream error", { status })));

    const error = await client.get("/echo", anySchema).catch((caught: unknown) => caught);

    expect(error).toMatchObject({ status, message, retryable: true });
  });

  it("объясняет отказ nginx принять слишком большой файл", async () => {
    server.use(http.post(echoUrl, () => new HttpResponse("<html>413</html>", { status: 413 })));

    await expect(client.post("/echo", anySchema, { body: new FormData() })).rejects.toThrow(
      "Файл слишком большой для загрузки",
    );
  });

  it("предпочитает detail от Gateway запасному тексту", async () => {
    server.use(
      http.get(echoUrl, () => HttpResponse.json({ detail: "Сервис недоступен" }, { status: 502 })),
    );

    await expect(client.get("/echo", anySchema)).rejects.toThrow("Сервис недоступен");
  });

  it("переводит сетевую ошибку в GatewayUnavailableError", async () => {
    server.use(http.get(echoUrl, () => HttpResponse.error()));

    await expect(client.get("/echo", anySchema)).rejects.toBeInstanceOf(GatewayUnavailableError);
  });

  it("не принимает ответ, который не совпал со схемой", async () => {
    server.use(http.get(echoUrl, () => HttpResponse.json({ id: 1 })));

    await expect(client.get("/echo", z.object({ id: z.string() }))).rejects.toBeInstanceOf(
      ZodError,
    );
  });
});

describe("HttpClient: методы и отмена", () => {
  it.each(["put", "delete"] as const)("отправляет %s с телом", async (method) => {
    let received: { method: string; body: unknown } | undefined;
    server.use(
      http.all(echoUrl, async ({ request }) => {
        received = { method: request.method, body: await request.json() };
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const result = await client[method]("/echo", z.undefined(), { body: { id: 1 } });

    expect(result).toBeUndefined();
    expect(received).toEqual({ method: method.toUpperCase(), body: { id: 1 } });
  });

  it("пробрасывает отмену запроса без подмены ошибки", async () => {
    server.use(http.get(echoUrl, () => new Promise(() => {})));
    const controller = new AbortController();

    const pending = client.get("/echo", anySchema, { signal: controller.signal });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("shouldRetry", () => {
  it.each([
    [new HttpError(500, ""), 0, true],
    [new HttpError(500, ""), 1, false],
    [new HttpError(404, ""), 0, false],
    [new GatewayUnavailableError(null), 0, true],
    [new Error("неизвестная"), 0, false],
  ])("%o после %i попыток → %s", (error, failures, expected) => {
    expect(shouldRetry(failures, error)).toBe(expected);
  });
});
