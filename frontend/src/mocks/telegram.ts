import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

/** Что ушло в бота: тесты проверяют, что кнопка отправила нужное */
export const telegramSent: Array<{ path: string; body: unknown }> = [];

let configured = true;
let enabled = true;

/** Настроен ли поддельный бот; без настройки кнопки отправки не показываются */
export function setTelegramConfigured(value: boolean) {
  configured = value;
}

export function resetTelegram() {
  telegramSent.length = 0;
  configured = true;
  enabled = true;
}

resetTelegram();

async function deliver(request: Request) {
  const body: unknown = request.method === "POST" ? await request.json().catch(() => null) : null;
  telegramSent.push({ path: new URL(request.url).pathname, body });
  return HttpResponse.json({ recipients: 1 });
}

function status() {
  return HttpResponse.json({
    enabled,
    configured,
    username: configured ? "octopus_bot" : null,
    polled_at: configured && enabled ? new Date().toISOString() : null,
    error: configured || !enabled ? null : "Бот не настроен",
  });
}

export const telegramHandlers = [
  http.get(apiUrl("/telegram/status"), status),
  http.put<never, { enabled: boolean }>(apiUrl("/telegram/polling"), async ({ request }) => {
    enabled = (await request.json()).enabled;
    return status();
  }),
  http.post(apiUrl("/telegram/messages"), ({ request }) => deliver(request)),
  http.post(apiUrl("/telegram/share/day"), ({ request }) => deliver(request)),
  http.post(apiUrl("/telegram/share/tracker-items/:itemId"), ({ request }) => deliver(request)),
];
