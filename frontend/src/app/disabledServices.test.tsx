import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

import { SERVICES } from "@/api/services";
import { SECTIONS } from "@/app/sections";
import { isSectionConnected, sectionHealthServices } from "@/app/useConnectedSections";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

/** Ответ Gateway, где перечисленные сервисы отмечены отключёнными на стенде */
function healthDisabling(...disabled: ReadonlyArray<string>) {
  return http.get("/api/check_all_services", () =>
    HttpResponse.json({
      gateway: { status: "ok" },
      ...Object.fromEntries(
        SERVICES.map((name) => [name, { status: disabled.includes(name) ? "disabled" : "ok" }]),
      ),
    }),
  );
}

describe("сервисы, отмеченные Gateway отключёнными", () => {
  it("прячут раздел и не считаются сбоем", async () => {
    server.use(healthDisabling("wishlist"));
    renderApp("/");

    const sidebar = await screen.findByRole("complementary");
    await waitFor(() =>
      expect(within(sidebar).queryByRole("link", { name: "Покупки" })).not.toBeInTheDocument(),
    );
    expect(within(sidebar).getByRole("link", { name: "Трекер" })).toBeInTheDocument();
    expect(screen.queryByTestId("services-alert")).not.toBeInTheDocument();
  });

  it("закрывают страницы раздела и по прямой ссылке", async () => {
    server.use(healthDisabling("tracker"));
    renderApp("/tracker");

    expect(
      await screen.findByRole("heading", { name: "Раздел не установлен" }),
    ).toBeInTheDocument();
  });

  it("убирают вкладку ачивок из дневника и закрывают её адрес", async () => {
    server.use(healthDisabling("achievements"));
    renderApp("/diary/achievements");

    expect(
      await screen.findByRole("heading", { name: "Раздел не установлен" }),
    ).toBeInTheDocument();
  });

  it("возвращают мудбордам свой раздел, если нет дневника", async () => {
    server.use(healthDisabling("diary"));
    const { router } = renderApp("/moodboards");

    expect(await screen.findByRole("button", { name: "Добавить мудборды" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/moodboards");
    const sidebar = screen.getByRole("complementary");
    expect(within(sidebar).getByRole("link", { name: "Мудборды" })).toBeInTheDocument();
  });

  it("оставляют командный центр с логами без планов и переноса данных", async () => {
    server.use(healthDisabling("roadmap", "exporter"));
    const { router } = renderApp("/center");

    await waitFor(() => expect(router.state.location.pathname).toBe("/center/logs"));
    const tabs = await screen.findByRole("navigation", { name: "Вкладки командного центра" });
    expect(tabs).toHaveTextContent("Логи");
    expect(tabs).not.toHaveTextContent("Планы");
    expect(tabs).not.toHaveTextContent("Перенос данных");
  });
});

/** Пути запросов к API, которые Web UI отправил за время теста */
function recordApiPaths(): ReadonlyArray<string> {
  const paths: string[] = [];
  server.events.on("request:start", ({ request }) => {
    paths.push(new URL(request.url).pathname);
  });
  return paths;
}

describe("Web UI не обращается к отключённым сервисам", () => {
  afterEach(() => server.events.removeAllListeners());

  it("прямая ссылка на раздел не запрашивает его сервис", async () => {
    server.use(healthDisabling("tracker"));
    const paths = recordApiPaths();
    renderApp("/tracker");

    expect(
      await screen.findByRole("heading", { name: "Раздел не установлен" }),
    ).toBeInTheDocument();
    expect(paths.filter((path) => path.startsWith("/api/tracker"))).toEqual([]);
  });

  it("логи с ошибками не запрашивают планы без Roadmap", async () => {
    server.use(healthDisabling("roadmap"));
    const paths = recordApiPaths();
    renderApp("/center/logs");

    expect(await screen.findByText(/notes\/broken/)).toBeInTheDocument();
    expect(paths.filter((path) => path.startsWith("/api/roadmap"))).toEqual([]);
  });

  it("логи с ошибками предлагают записать баг, когда Roadmap подключён", async () => {
    renderApp("/center/logs");

    expect(await screen.findAllByRole("button", { name: /^В баги/ })).not.toHaveLength(0);
  });

  it("план дня не спрашивает состояние бота без Telegram", async () => {
    server.use(healthDisabling("telegram"));
    const paths = recordApiPaths();
    renderApp("/planner");

    await screen.findByRole("heading", { level: 1 });
    await waitFor(() => expect(paths).toContain("/api/planner/suggestions"));
    expect(paths.filter((path) => path.startsWith("/api/telegram"))).toEqual([]);
  });
});

describe("командный центр на главной", () => {
  const onlyGateway = (service: string) => service === "gateway";

  it("есть и без планов и переноса данных: логи ведёт Gateway", () => {
    expect(isSectionConnected(SECTIONS.center, onlyGateway)).toBe(true);
  });

  it("проверяет связь с Gateway и подключёнными сервисами вкладок", () => {
    expect(sectionHealthServices(SECTIONS.center, onlyGateway)).toEqual(["gateway"]);
    expect(sectionHealthServices(SECTIONS.center, () => true)).toEqual([
      "gateway",
      "roadmap",
      "exporter",
    ]);
    // Разделу без Gateway, как «Фото и видео», проверять нечего
    expect(sectionHealthServices(SECTIONS.media, () => true)).toEqual([]);
  });
});
