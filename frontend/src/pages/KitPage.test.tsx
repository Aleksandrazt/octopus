import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { renderApp } from "@/test/renderApp";

describe("витрина библиотеки компонентов", () => {
  it("открывается по адресу /kit и показывает все разделы витрины", async () => {
    renderApp("/kit");

    expect(await screen.findByText("Библиотека компонентов")).toBeInTheDocument();
    for (const title of [
      "Цвета",
      "Кнопки",
      "Метки и фильтры",
      "Формы",
      "Состояния",
      "Заголовки и боковые блоки",
    ]) {
      expect(screen.getByRole("region", { name: title })).toBeInTheDocument();
    }
  });

  it("переключает фильтр-пример по нажатию", async () => {
    const user = userEvent.setup();
    renderApp("/kit");

    const group = await screen.findByRole("group", { name: "Тон фильтра" });
    const success = within(group).getByRole("button", { name: "success" });
    expect(success).toHaveAttribute("aria-pressed", "false");

    await user.click(success);
    expect(success).toHaveAttribute("aria-pressed", "true");
    expect(within(group).getByRole("button", { name: "accent" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
});
