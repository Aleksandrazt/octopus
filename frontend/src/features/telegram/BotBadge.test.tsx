import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { SERVICES } from "@/api/services";
import { setTelegramConfigured } from "@/mocks/telegram";
import { apiUrl } from "@/mocks/url";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

describe("плашка бота в командном центре", () => {
  it("включённый бот ведёт к своему журналу", async () => {
    renderApp("/center/plans");
    expect(await screen.findByRole("link", { name: "Бот включён" })).toHaveAttribute(
      "href",
      "/center/logs?service=telegram",
    );
  });

  it("выключатель рядом с плашкой выключает бота", async () => {
    const { user } = renderApp("/center/plans");
    const toggle = await screen.findByRole("switch", { name: /Бот на этом компьютере/ });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(await screen.findByRole("link", { name: "Бот выключен" })).toBeVisible();
    expect(toggle).not.toBeChecked();
  });

  it("возвращает включённое состояние, если выключить не удалось", async () => {
    server.use(
      http.put(apiUrl("/telegram/polling"), () =>
        HttpResponse.json({ detail: "Нет места" }, { status: 500 }),
      ),
    );
    const { user } = renderApp("/center/plans");
    const toggle = await screen.findByRole("switch", { name: /Бот на этом компьютере/ });
    await user.click(toggle);
    expect(await screen.findByText(/Нет места/)).toBeVisible();
    expect(toggle).toBeChecked();
  });

  it("ненастроенный бот так и назван", async () => {
    setTelegramConfigured(false);
    renderApp("/center/plans");
    expect(await screen.findByRole("link", { name: "Бот не настроен" })).toBeVisible();
  });

  it("сообщает о потере связи", async () => {
    server.use(http.get(apiUrl("/telegram/status"), () => HttpResponse.json({}, { status: 502 })));
    renderApp("/center/plans");
    expect(await screen.findByRole("link", { name: "Бот без связи" })).toBeVisible();
  });

  it("без сервиса бота говорит об этом и не шлёт ему запросов", async () => {
    const asked = vi.fn();
    server.use(
      http.get("/api/check_all_services", () =>
        HttpResponse.json(
          Object.fromEntries(
            ["gateway", ...SERVICES].map((name) => [
              name,
              { status: name === "telegram" ? "disabled" : "ok" },
            ]),
          ),
        ),
      ),
      http.get(apiUrl("/telegram/status"), () => {
        asked();
        return HttpResponse.json({});
      }),
    );
    renderApp("/center/plans");
    expect(await screen.findByText("Бот не установлен")).toBeVisible();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });
});
