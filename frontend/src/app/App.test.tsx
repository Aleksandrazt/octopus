import { render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { errorText } from "@/lib/errors";
import { renderApp } from "@/test/renderApp";

import { App } from "./App";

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

  it("показывает «Страница не найдена» на неизвестном адресе и ведёт на главную", async () => {
    const { user, router } = renderApp("/no-such-page");

    expect(await screen.findByRole("heading", { name: "Страница не найдена" })).toBeInTheDocument();
    expect(screen.getByText("/no-such-page")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/no-such-page");

    await user.click(screen.getByRole("link", { name: "На главную" }));
    expect(await screen.findByRole("heading", { name: "С чего начнём?" })).toBeInTheDocument();
  });

  it("при первом открытии раздела показывает заглушку без предупреждения о HydrateFallback", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    renderApp("/wishlist");

    expect(screen.getByRole("status", { name: "Загрузка раздела" })).toBeInTheDocument();
    // Чанк раздела загрузился: заглушка ушла, на её месте оболочка с боковой панелью
    await waitFor(() =>
      expect(screen.queryByRole("status", { name: "Загрузка раздела" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("complementary")).toBeInTheDocument();
    const messages = warn.mock.calls.map((args) => String(args[0]));
    expect(messages.filter((text) => text.includes("HydrateFallback"))).toEqual([]);
    warn.mockRestore();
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

  it("показывает сервисы по кнопке внизу боковой панели", async () => {
    const { user } = renderApp("/");
    const sidebar = await screen.findByRole("complementary");

    await user.click(
      await within(sidebar).findByRole("button", { name: "Сервисы: Gateway подключён" }),
    );

    const panel = await screen.findByRole("dialog", { name: "Состояние сервисов" });
    expect(within(panel).getByText("Gateway подключён")).toBeVisible();
    expect(within(panel).getByText("credentials")).toBeVisible();
    // Всё работает — тревожной точки на кнопке нет
    expect(screen.queryByTestId("services-alert")).toBeNull();
  });
});

describe("вспомогательные функции", () => {
  it("берёт текст ошибки или запасной текст", () => {
    expect(errorText(new Error("Сбой"), "Запасной")).toBe("Сбой");
    expect(errorText("строка", "Запасной")).toBe("Запасной");
  });
});
