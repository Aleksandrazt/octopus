import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SERVICES } from "@/api/services";
import { SECTION_LIST } from "@/app/sections";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

/** Кнопка сервисов внизу боковой панели; её имя говорит о связи с Gateway */
function gatewayButton(state: string) {
  return screen.findByRole("button", { name: `Сервисы: ${state}` });
}

describe("меню входа", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("показывает сегодняшний день в общем формате заголовка дня", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 19, 12));
    renderApp("/");

    expect(screen.getByText("Суббота, 19 декабря")).toBeInTheDocument();
  });

  it("показывает разделы и подключённый Gateway", async () => {
    renderApp("/");

    expect(screen.getByRole("heading", { name: "С чего начнём?" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Учётные данные" })).toBeInTheDocument();
    expect(await gatewayButton("Gateway подключён")).toBeInTheDocument();
    expect(screen.queryByText("нет связи")).not.toBeInTheDocument();
  });

  it("помечает разделы без связи, когда Gateway недоступен", async () => {
    server.use(http.get("/api/check_all_services", () => HttpResponse.error()));
    renderApp("/");

    expect(await gatewayButton("Gateway недоступен")).toBeInTheDocument();
    expect(screen.getByTestId("services-alert")).toHaveClass("bg-danger");
    // Разделы, которые работают целиком в браузере, от Gateway не зависят
    const dependent = SECTION_LIST.filter(
      (section) => section.services.length > 0 && !section.tabOf,
    );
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

    expect(await gatewayButton("Gateway подключён")).toBeInTheDocument();
    expect(await screen.findByTestId("services-alert")).toHaveClass("bg-warning");
    const [badge, ...rest] = await screen.findAllByText("нет связи");
    expect(rest).toHaveLength(0);
    expect(badge?.closest("a")).toHaveAttribute("href", "/credentials");
  });
});

/** Ответ Gateway, в котором нет отключённых на стенде сервисов */
function healthWithout(...disabled: ReadonlyArray<string>) {
  return http.get("/api/check_all_services", () =>
    HttpResponse.json({
      gateway: { status: "ok" },
      ...Object.fromEntries(
        SERVICES.filter((name) => !disabled.includes(name)).map((name) => [name, { status: "ok" }]),
      ),
    }),
  );
}

describe("отключённые сервисы", () => {
  it("прячут раздел из меню и с главной, а не помечают его «нет связи»", async () => {
    server.use(healthWithout("tracker", "credentials"));
    renderApp("/");

    const sidebar = await screen.findByRole("complementary");
    await waitFor(() =>
      expect(within(sidebar).queryByRole("link", { name: "Трекер" })).not.toBeInTheDocument(),
    );
    expect(within(sidebar).queryByRole("link", { name: "Учётные данные" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Трекер" })).not.toBeInTheDocument();
    expect(screen.queryByText("нет связи")).not.toBeInTheDocument();
    // Раздел без сервисов за Gateway и подключённые разделы на месте
    expect(within(sidebar).getByRole("link", { name: "Фото и видео" })).toBeInTheDocument();
    expect(within(sidebar).getByRole("link", { name: "Покупки" })).toBeInTheDocument();
  });

  it("не прячут разделы, пока Gateway недоступен: это «нет связи», а не отключение", async () => {
    server.use(http.get("/api/check_all_services", () => HttpResponse.error()));
    renderApp("/");

    expect(await gatewayButton("Gateway недоступен")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Трекер" })).toBeInTheDocument();
  });

  it("убирают вкладку отключённой половины «Заметок и публикаций»", async () => {
    server.use(healthWithout("publications"));
    renderApp("/notes");

    const tabs = await screen.findByRole("navigation", { name: "Заметки и публикации" });
    await waitFor(() =>
      expect(within(tabs).queryByRole("link", { name: "Публикации" })).not.toBeInTheDocument(),
    );
    expect(within(tabs).getByRole("link", { name: "Заметки" })).toBeInTheDocument();
    // Раздел остаётся: его вторая половина подключена и он не помечен «нет связи»
    expect(screen.getAllByRole("link", { name: "Заметки и публикации" })[0]).toBeInTheDocument();
  });
});

describe("заметки и публикации", () => {
  it("живут в одном разделе: вкладки переключают сервисы, пункт меню один", async () => {
    const { user, router } = renderApp("/notes");
    const tabs = await screen.findByRole("navigation", { name: "Заметки и публикации" });
    await user.click(within(tabs).getByRole("link", { name: "Публикации" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/publications"));
    const menu = (await screen.findAllByRole("link", { name: "Заметки и публикации" }))[0];
    expect(menu).toHaveAttribute("aria-current", "page");
    // Отдельного пункта меню у публикаций нет: ссылка только во вкладках
    expect(screen.getAllByRole("link", { name: "Публикации" })).toHaveLength(1);
  });
});
