import { render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { errorText } from "@/lib/errors";
import { renderApp } from "@/test/renderApp";

import { App } from "./App";
import { isSectionId } from "./sections";

describe("приложение", () => {
  it("открывает меню входа по корневому адресу браузера", async () => {
    window.history.replaceState(null, "", "/");
    render(<App />);

    expect(await screen.findByRole("heading", { name: "С чего начнём?" })).toBeInTheDocument();
  });

  it("возвращает в меню со старого адреса убранного раздела «Сценарии»", async () => {
    const { router } = renderApp("/workflow");

    expect(await screen.findByRole("heading", { name: "С чего начнём?" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");
  });

  it.each(["/development/runs", "/development/runs/0b8c3c2e-5a3a-4f7e-9d43-1c2b3a4d5e6f"])(
    "ведёт со старого адреса убранных «Запусков» %s к задачам",
    async (path) => {
      const { router } = renderApp(path);

      await waitFor(() => expect(router.state.location.pathname).toBe("/development/tasks"));
    },
  );

  it("возвращает в меню с неизвестного раздела", async () => {
    const { router } = renderApp("/unknown");

    expect(await screen.findByRole("heading", { name: "С чего начнём?" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");
  });

  it("открывает раздел из выдвижного меню и закрывает его", async () => {
    const { user, router } = renderApp("/");

    await user.click(screen.getByRole("button", { name: "Открыть меню" }));
    const drawer = await screen.findByRole("dialog", { name: "Разделы" });
    await user.click(within(drawer).getByRole("link", { name: "Покупки" }));

    // Раздел грузится отдельным чанком, адрес меняется после его загрузки
    await waitFor(() => expect(router.state.location.pathname).toBe("/wishlist"));
    expect(screen.queryByRole("dialog", { name: "Разделы" })).not.toBeInTheDocument();
  });

  it("раскрывает список сервисов под индикатором Gateway", async () => {
    const { user } = renderApp("/");
    const sidebar = await screen.findByRole("complementary");

    await user.click(await within(sidebar).findByText("Gateway подключён"));

    expect(screen.getAllByText("credentials")[0]).toBeVisible();
  });
});

describe("вспомогательные функции", () => {
  it("узнаёт разделы из реестра", () => {
    expect(isSectionId("credentials")).toBe(true);
    expect(isSectionId("nope")).toBe(false);
    expect(isSectionId(undefined)).toBe(false);
  });

  it("берёт текст ошибки или запасной текст", () => {
    expect(errorText(new Error("Сбой"), "Запасной")).toBe("Сбой");
    expect(errorText("строка", "Запасной")).toBe("Запасной");
  });
});
