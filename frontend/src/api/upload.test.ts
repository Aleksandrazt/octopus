import { afterEach, describe, expect, it, vi } from "vitest";

import { GatewayUnavailableError, HttpError } from "./http";
import { uploadFile } from "./upload";

/** Поддельный XHR: тест сам решает, чем закончится отправка */
class FakeRequest {
  static last: FakeRequest | null = null;
  status = 0;
  responseText = "";
  headers: Record<string, string> = {};
  sent: unknown = null;
  upload: { onprogress: ((event: Partial<ProgressEvent>) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;

  constructor() {
    FakeRequest.last = this;
  }

  open() {}

  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }

  send(body: unknown) {
    this.sent = body;
  }

  abort() {
    this.onabort?.();
  }

  finish(status: number, text: string) {
    this.status = status;
    this.responseText = text;
    this.onload?.();
  }
}

function request(): FakeRequest {
  if (!FakeRequest.last) throw new Error("Запрос не отправлен");
  return FakeRequest.last;
}

describe("uploadFile", () => {
  afterEach(() => vi.unstubAllGlobals());

  const file = new File(["data"], "film.bin");

  it("сообщает долю отправленного и отдаёт ответ", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    const progress = vi.fn();
    const done = uploadFile("/api/up", file, progress);
    request().upload.onprogress?.({ lengthComputable: false, loaded: 1, total: 2 });
    request().upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 });
    request().finish(200, '{"id":"1"}');

    await expect(done).resolves.toEqual({ id: "1" });
    expect(progress).toHaveBeenCalledExactlyOnceWith(0.25);
    expect(request().headers["Content-Type"]).toBe("application/octet-stream");
    expect(request().sent).toBe(file);
  });

  it("переводит ответ с ошибкой в HttpError с текстом detail или кодом", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    const withDetail = uploadFile("/api/up", file);
    request().finish(413, '{"detail":"Слишком большой файл"}');
    await expect(withDetail).rejects.toEqual(new HttpError(413, "Слишком большой файл"));

    const plain = uploadFile("/api/up", file);
    request().finish(500, "не json");
    await expect(plain).rejects.toThrow("Файл не загрузился (код 500)");
  });

  it("сообщает о недоступном Gateway и об отмене", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    const failed = uploadFile("/api/up", file);
    request().onerror?.();
    await expect(failed).rejects.toBeInstanceOf(GatewayUnavailableError);

    const controller = new AbortController();
    const cancelled = uploadFile("/api/up", file, undefined, controller.signal);
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
  });
});
