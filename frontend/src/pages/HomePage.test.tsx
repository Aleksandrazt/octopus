import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { SERVICES } from "@/api/services";
import { SECTION_LIST } from "@/app/sections";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

describe("меню входа", () => {
  it("показывает разделы и подключённый Gateway", async () => {
    renderApp("/");

    expect(screen.getByRole("heading", { name: "С чего начнём?" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Учётные данные" })).toBeInTheDocument();
    expect(await screen.findByText("Gateway подключён")).toBeInTheDocument();
    expect(screen.queryByText("нет связи")).not.toBeInTheDocument();
  });

  it("помечает разделы без связи, когда Gateway недоступен", async () => {
    server.use(http.get("/api/check_all_services", () => HttpResponse.error()));
    renderApp("/");

    expect(await screen.findByText("Gateway недоступен")).toBeInTheDocument();
    // Разделы, которые работают целиком в браузере, от Gateway не зависят
    const dependent = SECTION_LIST.filter((section) => section.services.length > 0);
    expect(await screen.findAllByText("нет связи")).toHaveLength(dependent.length);
  });

  it("помечает только раздел, сервис которого не отвечает", async () => {
    server.use(
      http.get("/api/check_all_services", () =>
        HttpResponse.json({
          gateway: { status: "ok" },
          ...Object.fromEntries(SERVICES.map((name) => [name, { status: "ok" }])),
          credentials: { status: "error", error: "credentials недоступен" },
        }),
      ),
    );
    renderApp("/");

    expect(await screen.findByText("Gateway подключён")).toBeInTheDocument();
    const [badge, ...rest] = await screen.findAllByText("нет связи");
    expect(rest).toHaveLength(0);
    expect(badge?.closest("a")).toHaveAttribute("href", "/credentials");
  });
});
