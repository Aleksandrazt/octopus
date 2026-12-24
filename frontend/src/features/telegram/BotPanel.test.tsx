import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { setTelegramConfigured, telegramSent } from "@/mocks/telegram";
import { apiUrl } from "@/mocks/url";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

const LOGS = "/center/logs?service=telegram";

describe("бот Telegram в командном центре", () => {
  it("отправляет пробное сообщение и очищает поле", async () => {
    const { user } = renderApp(LOGS);
    const state = await screen.findByRole("region", { name: "Состояние бота" });
    expect(within(state).getByText("Работает")).toBeVisible();
    expect(within(state).getByRole("link", { name: "@octopus_bot" })).toBeVisible();

    const form = screen.getByRole("form", { name: "Пробное сообщение" });
    const send = within(form).getByRole("button", { name: "Отправить" });
    expect(send).toBeDisabled();
    await user.type(within(form).getByLabelText("Сообщение в бота"), "проверка связи");
    await user.click(send);

    expect(await screen.findByText("Отправлено в Telegram")).toBeVisible();
    expect(telegramSent).toEqual([
      { path: expect.stringMatching(/\/telegram\/messages$/), body: { text: "проверка связи" } },
    ]);
    await waitFor(() => expect(within(form).getByLabelText("Сообщение в бота")).toHaveValue(""));
  });

  it("выключается и включается, а отправка из приложения остаётся", async () => {
    const { user } = renderApp(LOGS);
    const state = await screen.findByRole("region", { name: "Состояние бота" });
    const panelSwitch = within(state).getByRole("switch", { name: /Бот на этом компьютере/ });
    await user.click(panelSwitch);
    expect(await within(state).findByText("Выключен")).toBeVisible();
    expect(await screen.findByText("Бот выключен на этом компьютере")).toBeVisible();
    expect(screen.getByRole("form", { name: "Пробное сообщение" })).toBeVisible();

    await waitFor(() => expect(panelSwitch).toBeEnabled());
    await user.click(panelSwitch);
    expect(await within(state).findByText("Работает")).toBeVisible();
  });

  it("без настройки показывает шаги подключения", async () => {
    setTelegramConfigured(false);
    renderApp(LOGS);
    const state = await screen.findByRole("region", { name: "Состояние бота" });
    expect(within(state).getByText("Не настроен")).toBeVisible();
    expect(screen.getByRole("region", { name: "Как настроить" })).toBeVisible();
    expect(screen.queryByRole("form", { name: "Пробное сообщение" })).toBeNull();
  });

  it("показывает сбой связи бота с Telegram", async () => {
    server.use(
      http.get(apiUrl("/telegram/status"), () =>
        HttpResponse.json({
          enabled: true,
          configured: true,
          username: null,
          polled_at: null,
          error: "Telegram не отвечает",
        }),
      ),
    );
    renderApp(LOGS);
    const state = await screen.findByRole("region", { name: "Состояние бота" });
    expect(within(state).getByText("Сбой связи")).toBeVisible();
    expect(within(state).getByText("Telegram не отвечает")).toBeVisible();
  });

  it("сообщает, что сервис бота не отвечает, и показывает ошибку отправки", async () => {
    server.use(
      http.get(apiUrl("/telegram/status"), () =>
        HttpResponse.json({ detail: "Бот упал" }, { status: 400 }),
      ),
    );
    renderApp(LOGS);
    expect(await screen.findByText("Сервис бота не отвечает: Бот упал")).toBeVisible();
  });

  it("показывает ошибку, если сообщение не ушло", async () => {
    server.use(
      http.post(apiUrl("/telegram/messages"), () =>
        HttpResponse.json({ detail: "Нет получателей" }, { status: 409 }),
      ),
    );
    const { user } = renderApp(LOGS);
    const form = await screen.findByRole("form", { name: "Пробное сообщение" });
    await user.type(within(form).getByLabelText("Сообщение в бота"), "привет");
    await user.click(within(form).getByRole("button", { name: "Отправить" }));
    expect(await screen.findByText("Нет получателей")).toBeVisible();
    expect(within(form).getByLabelText("Сообщение в бота")).toHaveValue("привет");
  });
});
