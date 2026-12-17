import { z } from "zod";

import { gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";

const statusSchema = z
  .object({
    configured: z.boolean(),
    username: z.string().nullable(),
    polled_at: z.iso.datetime({ offset: true }).nullable(),
    error: z.string().nullable(),
  })
  .transform(({ polled_at, ...rest }) => ({
    ...rest,
    polledAt: polled_at === null ? null : new Date(polled_at),
  }));

/** Состояние бота: настроен ли, имя, последний ответ Telegram и ошибка */
export type BotStatus = z.output<typeof statusSchema>;

/** Совпадают с EventKind в services/telegram/journal.py */
export const EVENT_KINDS = [
  "command",
  "button",
  "shared",
  "ignored",
  "error",
  "connected",
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

const journalEntrySchema = z
  .object({ at: z.iso.datetime({ offset: true }), kind: z.enum(EVENT_KINDS), text: z.string() })
  .transform(({ at, ...rest }) => ({ ...rest, at: new Date(at) }));

/** Событие журнала бота */
export type JournalEntry = z.output<typeof journalEntrySchema>;

/** Скольким допущенным пользователям ушло сообщение */
const deliveredSchema = z
  .object({ recipients: z.number().int().nonnegative() })
  .transform(({ recipients }) => recipients);

const BASE_PATH = "/telegram";

/** Клиент маршрутов /telegram в Gateway */
export class TelegramApi {
  constructor(private readonly client: HttpClient) {}

  status(signal?: AbortSignal): Promise<BotStatus> {
    return this.client.get(`${BASE_PATH}/status`, statusSchema, { signal });
  }

  /** Последние события бота, сначала новые */
  journal(limit: number, signal?: AbortSignal): Promise<JournalEntry[]> {
    return this.client.get(`${BASE_PATH}/journal`, z.array(journalEntrySchema), {
      query: { limit },
      signal,
    });
  }

  sendText(text: string): Promise<number> {
    return this.client.post(`${BASE_PATH}/messages`, deliveredSchema, { body: { text } });
  }

  /** План дня с кнопками отметки дел; события календаря — в часовом поясе браузера */
  shareDay(day: string, tz: string): Promise<number> {
    return this.client.post(`${BASE_PATH}/share/day`, deliveredSchema, { body: { day, tz } });
  }

  /** Карточка позиции трекера с кадрами и кнопками файлов */
  shareTrackerItem(itemId: string): Promise<number> {
    return this.client.post(`${BASE_PATH}/share/tracker-items/${itemId}`, deliveredSchema);
  }
}

export const telegramApi = new TelegramApi(gateway);
