import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { setTelegramConfigured, telegramSent } from "@/mocks/telegram";
import { renderApp } from "@/test/renderApp";

describe("раздел Telegram", () => {
  it("показывает, что бот работает, и журнал событий", async () => {
    renderApp("/telegram");

    const status = await screen.findByRole("region", { name: "Состояние бота" });
    expect(within(status).getByText("Работает")).toBeVisible();
    expect(within(status).getByRole("link", { name: "@conductor_bot" })).toHaveAttribute(
      "href",
      "https://t.me/conductor_bot",
    );
    const journal = screen.getByRole("region", { name: "Журнал" });
    const rows = await within(journal).findAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Кнопка «отметка дела»: Сделано");
    expect(within(journal).getByText(/Пользователь 2002/)).toBeVisible();
  });

  it("отправляет пробное сообщение и показывает его в журнале", async () => {
    renderApp("/telegram");

    await userEvent.type(await screen.findByLabelText("Сообщение в бота"), "Проверка связи");
    await userEvent.click(screen.getByRole("button", { name: "Отправить" }));

    expect(await screen.findByText("Отправлено в Telegram")).toBeInTheDocument();
    expect(telegramSent).toEqual([
      { path: expect.stringMatching(/\/telegram\/messages$/), body: { text: "Проверка связи" } },
    ]);
    expect(
      await screen.findByText("Из приложения", { selector: "li span:last-child" }),
    ).toBeVisible();
    expect(screen.getByLabelText("Сообщение в бота")).toHaveValue("");
  });

  it("без настройки объясняет, как подключить бота", async () => {
    setTelegramConfigured(false);
    renderApp("/telegram");

    expect(await screen.findByText("Не настроен")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Как подключить бота" })).toBeVisible();
    expect(screen.getByRole("link", { name: "«Учётные данные»" })).toHaveAttribute(
      "href",
      "/credentials",
    );
    expect(screen.queryByLabelText("Сообщение в бота")).not.toBeInTheDocument();
  });
});
