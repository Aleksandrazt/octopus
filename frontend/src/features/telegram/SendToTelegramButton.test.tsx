import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resetPlanner } from "@/mocks/planner";
import { setTelegramConfigured, telegramSent } from "@/mocks/telegram";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

const DAY = "2026-12-16";

describe("отправка в Telegram", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("отправляет открытый день в бота с часовым поясом браузера", async () => {
    resetPlanner([]);
    renderApp(`/planner/${DAY}`);

    await userEvent.click(await screen.findByRole("button", { name: "Отправить в Telegram" }));

    expect(await screen.findByText("Отправлено в Telegram")).toBeInTheDocument();
    expect(telegramSent).toEqual([
      {
        path: expect.stringMatching(/\/telegram\/share\/day$/),
        body: { day: DAY, tz: Intl.DateTimeFormat().resolvedOptions().timeZone },
      },
    ]);
  });

  it("показывает, что отправка идёт", async () => {
    resetPlanner([]);
    let finish = () => {};
    const sending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    server.use(
      http.post("*/telegram/share/day", async () => {
        await sending;
      }),
    );
    renderApp(`/planner/${DAY}`);

    const button = await screen.findByRole("button", { name: "Отправить в Telegram" });
    await userEvent.click(button);

    expect(await within(button).findByRole("status", { name: "Отправляю" })).toBeInTheDocument();
    expect(button).toBeDisabled();
    finish();
    await waitFor(() => expect(within(button).queryByRole("status")).not.toBeInTheDocument());
  });

  it("не показывает кнопку, пока бот не настроен", async () => {
    // Год в заголовке зависит от текущей даты: подменяем только её, таймеры остаются настоящими
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${DAY}T12:00:00Z`));
    setTelegramConfigured(false);
    resetPlanner([]);
    renderApp(`/planner/${DAY}`);

    expect(await screen.findByRole("heading", { name: "Среда, 16 декабря" })).toBeInTheDocument();
    await waitFor(() => expect(telegramSent).toEqual([]));
    expect(screen.queryByRole("button", { name: "Отправить в Telegram" })).not.toBeInTheDocument();
  });
});
