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
