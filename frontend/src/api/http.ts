import { z } from "zod";

import { optional } from "@/lib/promises";

const GATEWAY_UNREACHABLE = "Gateway недоступен. Проверь, что стенд запущен";

/** Базовая ошибка обращения к API: интерфейс показывает её message пользователю */
export abstract class ApiError extends Error {
  /** Повторный запрос может помочь: сеть, таймаут, ошибка 5xx */
  abstract readonly retryable: boolean;
}

/** Сервер ответил кодом ошибки; текст взят из поля detail ответа FastAPI */
export class HttpError extends ApiError {
  override readonly name = "HttpError";

  constructor(
    readonly status: number,
    message: string,
    /** Код причины из поля code: по нему интерфейс подсказывает, что исправить */
    readonly code?: string,
  ) {
    super(message);
  }

  get retryable(): boolean {
    return this.status >= 500;
  }
}

/** Gateway не ответил: не запущен, недоступен по сети или запрос отменён */
export class GatewayUnavailableError extends ApiError {
  override readonly name = "GatewayUnavailableError";
  readonly retryable = true;

  constructor(cause: unknown) {
    super(GATEWAY_UNREACHABLE, { cause });
  }
}

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

type QueryValue = string | number | boolean;

/** Параметры адреса; массив повторяет параметр: status=2&status=3 */
export type Query = Readonly<Record<string, QueryValue | ReadonlyArray<QueryValue> | undefined>>;

interface RequestOptions {
  readonly query?: Query;
  readonly body?: unknown;
  /** Сигнал отмены, который TanStack Query передаёт в queryFn */
  readonly signal?: AbortSignal;
}

/**
 * Клиент HTTP API: собирает адрес, отправляет JSON, переводит ошибки транспорта и ответа
 * в ApiError и проверяет тело ответа схемой zod на границе приложения
 */
export class HttpClient {
  constructor(private readonly baseUrl: string) {}

  get<T>(path: string, schema: z.ZodType<T>, options?: Omit<RequestOptions, "body">) {
    return this.request("GET", path, schema, options);
  }

  post<T>(path: string, schema: z.ZodType<T>, options?: RequestOptions) {
    return this.request("POST", path, schema, options);
  }

  put<T>(path: string, schema: z.ZodType<T>, options?: RequestOptions) {
    return this.request("PUT", path, schema, options);
  }

  patch<T>(path: string, schema: z.ZodType<T>, options?: RequestOptions) {
    return this.request("PATCH", path, schema, options);
  }

  delete<T>(path: string, schema: z.ZodType<T>, options?: RequestOptions) {
    return this.request("DELETE", path, schema, options);
  }

  async request<T>(
    method: Method,
    path: string,
    schema: z.ZodType<T>,
    { query, body, signal }: RequestOptions = {},
  ): Promise<T> {
    const response = await this.send(this.url(path, query), { method, signal, ...encode(body) });
    if (!response.ok) {
      const { message, code } = await errorDetails(response);
      throw new HttpError(response.status, message, code);
    }
    return schema.parse(await readJson(response));
  }

  url(path: string, query: Query = {}): string {
    const url = new URL(`${this.baseUrl}${path}`, globalThis.location?.origin);
    Object.entries(query).forEach(([key, value]) => {
      if (value === undefined) return;
      const values: ReadonlyArray<QueryValue> = Array.isArray(value) ? value : [value];
      values.forEach((item) => url.searchParams.append(key, String(item)));
    });
    return url.toString();
  }

  private async send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, init);
    } catch (error) {
      // Отмену запроса не маскируем: TanStack Query ждёт именно AbortError.
      // Проверяем сигнал, а не класс ошибки: DOMException бывает из другого окружения
      if (init.signal?.aborted) {
        throw error;
      }
      throw new GatewayUnavailableError(error);
    }
  }
}

/**
 * Тело запроса: FormData уходит как multipart, и границу частей браузер пишет в заголовок сам,
 * остальное — JSON
 */
function encode(body: unknown): Pick<RequestInit, "headers" | "body"> {
  if (body === undefined) {
    return {};
  }
  if (body instanceof FormData) {
    return { body };
  }
  return { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  return text ? JSON.parse(text) : undefined;
}

const detailSchema = z.object({
  detail: z.union([z.string(), z.array(z.object({ msg: z.string() })).nonempty()]),
  code: z.string().optional(),
});

/** Тексты для ответов без detail: так отвечают nginx и прокси Vite, не дойдя до Gateway */
const STATUS_FALLBACKS: Readonly<Record<number, string>> = {
  413: "Файл слишком большой для загрузки. Уменьши его и попробуй ещё раз",
  502: GATEWAY_UNREACHABLE,
  503: "Сервис временно недоступен",
  504: "Истекло время ожидания ответа",
};

/** FastAPI отдаёт detail строкой, а ошибки проверки — списком с полем msg */
async function errorDetails(response: Response): Promise<{ message: string; code?: string }> {
  const fallback = STATUS_FALLBACKS[response.status] ?? `Ошибка ${response.status}`;
  // Тело ошибки могло не быть JSON: тогда текст ошибки берётся по коду ответа
  const parsed = detailSchema.safeParse(await optional(readJson(response)));
  if (!parsed.success) {
    return { message: fallback };
  }
  const { detail, code } = parsed.data;
  const message = typeof detail === "string" ? detail : detail.map((item) => item.msg).join("; ");
  return { message, code };
}
