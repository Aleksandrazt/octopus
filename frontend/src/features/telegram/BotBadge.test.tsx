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

  it("ненастроенный бот выключен", async () => {
    setTelegramConfigured(false);
    renderApp("/center/plans");
    expect(await screen.findByRole("link", { name: "Бот выключен" })).toBeVisible();
  });

  it("сообщает о потере связи", async () => {
    server.use(http.get(apiUrl("/telegram/status"), () => HttpResponse.json({}, { status: 502 })));
    renderApp("/center/plans");
    expect(await screen.findByRole("link", { name: "Бот без связи" })).toBeVisible();
  });

  it("без сервиса бота показывает «выключен» и не шлёт ему запросов", async () => {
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
    expect(await screen.findByText("Бот выключен")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Бот выключен" })).toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });
});
