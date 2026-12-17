import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

/** Что ушло в бота: тесты проверяют, что кнопка отправила нужное */
export const telegramSent: Array<{ path: string; body: unknown }> = [];

let configured = true;

/** События поддельного журнала, сначала новые */
export const telegramJournal: Array<{ at: string; kind: string; text: string }> = [];

function journalDefaults() {
  return [
    { at: "2026-12-17T11:36:05Z", kind: "button", text: "Кнопка «отметка дела»: Сделано" },
    { at: "2026-12-17T11:35:40Z", kind: "command", text: "Команда /today" },
    {
      at: "2026-12-17T11:35:00Z",
      kind: "ignored",
      text: "Пользователь 2002 в личном чате: проигнорирован",
    },
    { at: "2026-12-17T11:30:00Z", kind: "connected", text: "Бот подключён как @conductor_bot" },
  ];
}

/** Настроен ли поддельный бот; без настройки кнопки отправки не показываются */
export function setTelegramConfigured(value: boolean) {
  configured = value;
}

export function resetTelegram() {
  telegramSent.length = 0;
  configured = true;
  telegramJournal.splice(0, telegramJournal.length, ...journalDefaults());
}

resetTelegram();

async function deliver(request: Request) {
  const body: unknown = request.method === "POST" ? await request.json().catch(() => null) : null;
  telegramSent.push({ path: new URL(request.url).pathname, body });
  telegramJournal.unshift({ at: new Date().toISOString(), kind: "shared", text: "Из приложения" });
  return HttpResponse.json({ recipients: 1 });
}

export const telegramHandlers = [
  http.get(apiUrl("/telegram/status"), () =>
    HttpResponse.json({
      configured,
      username: configured ? "conductor_bot" : null,
      polled_at: configured ? new Date().toISOString() : null,
      error: configured ? null : "Бот не настроен",
    }),
  ),
  http.get(apiUrl("/telegram/journal"), () => HttpResponse.json(telegramJournal)),
  http.post(apiUrl("/telegram/messages"), ({ request }) => deliver(request)),
  http.post(apiUrl("/telegram/share/day"), ({ request }) => deliver(request)),
  http.post(apiUrl("/telegram/share/tracker-items/:itemId"), ({ request }) => deliver(request)),
];
