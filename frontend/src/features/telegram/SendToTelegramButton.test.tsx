import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resetPlanner } from "@/mocks/planner";
import { setTelegramConfigured, telegramSent } from "@/mocks/telegram";
import { renderApp } from "@/test/renderApp";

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
