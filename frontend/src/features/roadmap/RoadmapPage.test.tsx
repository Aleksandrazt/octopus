import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { mockRoadmap, resetRoadmap } from "@/mocks/roadmap";
import { apiUrl } from "@/mocks/url";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

import { DEFAULT_FILTERS, filterParams, readFilters, visibleParts } from "./progress";

function itemTexts(sectionTitle: string) {
  return within(screen.getByRole("list", { name: sectionTitle }))
    .getAllByRole("listitem")
    .map((row) => row.getAttribute("aria-label"));
}

function sectionTitles() {
  return [...document.querySelectorAll("main details summary")].map(
    (summary) => summary.querySelector(".font-medium")?.textContent,
  );
}

describe("планы проекта", () => {
  it("показывает прогресс без отменённых пунктов, этапы и состояние разделов", async () => {
    renderApp("/roadmap");

    const summary = await screen.findByRole("region", { name: "Общий прогресс" });
    expect(summary).toHaveTextContent("Сделано 3 из 6 пунктов · 50%");
    expect(within(summary).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
    expect(screen.getByRole("region", { name: "Карта этапов" })).toHaveTextContent(
      "6. Новые личные модули",
    );
    expect(screen.getByRole("listitem", { name: "В работе: Экспорт в `CSV`" })).toContainHTML(
      "<code",
    );
    expect(screen.getByRole("listitem", { name: "Отменено: Импорт из Excel" })).toBeInTheDocument();
    const purchases = screen.getByRole("list", { name: "Web UI: покупки" }).closest("details");
    expect(purchases?.querySelector("summary")).toHaveTextContent("В работе");
    expect(purchases).toHaveAttribute("open");
    const diary = screen.getByRole("region", { name: "Что сделано" }).querySelector("details");
    expect(diary).not.toHaveAttribute("open");
  });

  it("отбирает пункты по состоянию, приоритету и тексту и скрывает сделанное", async () => {
    const { user, router } = renderApp("/roadmap");
    await screen.findByRole("list", { name: "Web UI: покупки" });

    await user.click(screen.getByRole("button", { name: "Скрыть сделанное" }));
    expect(router.state.location.search).toBe("?hide=done");
    expect(sectionTitles()).toEqual(["Web UI: покупки", "Списки дел на день"]);
    expect(itemTexts("Web UI: покупки")).toEqual(["В работе: Экспорт в `CSV`"]);

    await user.selectOptions(screen.getByRole("combobox", { name: "Отбор по приоритету" }), "high");
    expect(sectionTitles()).toEqual(["Web UI: покупки", "Списки дел на день"]);
    expect(itemTexts("Списки дел на день")).toEqual(["Впереди: План на день"]);

    await user.click(screen.getByRole("button", { name: "В работе" }));
    expect(sectionTitles()).toEqual(["Web UI: покупки"]);

    // Соседи скрыты отбором, поэтому переставлять нечего
    expect(screen.queryByRole("button", { name: /^Поднять:/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Опустить:/ })).not.toBeInTheDocument();

    await user.type(screen.getByRole("searchbox", { name: "Поиск по пунктам" }), "нет такого");
    expect(screen.getByText("Под отбор ничего не подходит")).toBeInTheDocument();

    // Часть добавляется и при отборе: он сбрасывается, чтобы пустая часть была видна
    await user.type(screen.getByRole("textbox", { name: "Новая часть" }), "Идеи{Enter}");
    expect(await screen.findByRole("region", { name: "Идеи" })).toBeInTheDocument();
    expect(router.state.location.search).toBe("");
  });

  it("сортирует пункты по важности без кнопок перестановки", async () => {
    const { user } = renderApp("/roadmap?sort=priority");
    await screen.findByRole("list", { name: "Списки дел на день" });
    expect(itemTexts("Списки дел на день")).toEqual([
      "Впереди: План на день",
      "Впереди: Список дел",
    ]);
    expect(screen.queryByRole("button", { name: "Поднять: План на день" })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByRole("combobox", { name: "Порядок пунктов" }), "order");
    expect(itemTexts("Списки дел на день")).toEqual([
      "Впереди: Список дел",
      "Впереди: План на день",
    ]);
  });

  it("добавляет, отмечает, правит, переставляет, переносит и удаляет пункты", async () => {
    const { user } = renderApp("/roadmap");
    await screen.findByRole("list", { name: "Списки дел на день" });

    await user.type(
      screen.getByRole("textbox", { name: "Новый пункт в разделе «Списки дел на день»" }),
      "Напоминания{Enter}",
    );
    await waitFor(() => expect(itemTexts("Списки дел на день")).toContain("Впереди: Напоминания"));

    const row = screen.getByRole("listitem", { name: "Впереди: Напоминания" });
    await user.click(within(row).getByRole("button", { name: "Отметить сделанным" }));
    await screen.findByRole("listitem", { name: "Сделано: Напоминания" });

    const done = screen.getByRole("listitem", { name: "Сделано: Напоминания" });
    await user.click(within(done).getByRole("button", { name: "Изменить: текст пункта" }));
    const input = within(done).getByRole("textbox", { name: "текст пункта" });
    await user.clear(input);
    await user.type(input, "Напоминания в Telegram{Enter}");
    const renamed = await screen.findByRole("listitem", {
      name: "Сделано: Напоминания в Telegram",
    });

    await user.selectOptions(within(renamed).getByRole("combobox", { name: "Приоритет" }), "low");
    await user.click(
      within(renamed).getByRole("button", { name: "Поднять: Напоминания в Telegram" }),
    );
    await waitFor(() =>
      expect(itemTexts("Списки дел на день")).toEqual([
        "Впереди: Список дел",
        "Сделано: Напоминания в Telegram",
        "Впереди: План на день",
      ]),
    );

    const plan = screen.getByRole("listitem", { name: "Впереди: План на день" });
    const purchases = mockRoadmap().parts[0]?.sections[1]?.id_ ?? "";
    await user.selectOptions(
      within(plan).getByRole("combobox", { name: "Перенести в раздел" }),
      purchases,
    );
    await waitFor(() => expect(itemTexts("Web UI: покупки")).toContain("Впереди: План на день"));

    const moved = screen.getByRole("listitem", { name: "Впереди: План на день" });
    await user.click(within(moved).getByRole("button", { name: "Удалить: План на день" }));
    await user.click(await screen.findByRole("button", { name: "Удалить" }));
    await waitFor(() =>
      expect(screen.queryByRole("listitem", { name: /План на день/ })).not.toBeInTheDocument(),
    );
    expect(mockRoadmap().parts[1]?.sections[0]?.items.map(({ priority }) => priority)).toEqual([
      "low",
      "low",
    ]);
  });

  it("добавляет и переименовывает разделы и части", async () => {
    const { user } = renderApp("/roadmap");
    await screen.findByRole("list", { name: "Списки дел на день" });

    await user.type(
      screen.getByRole("textbox", { name: "Новый раздел в части «Планы развития»" }),
      "Ачивки{Enter}",
    );
    expect(await screen.findByText("Пунктов пока нет")).toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "Новая часть" }), "Идеи{Enter}");
    const ideas = await screen.findByRole("region", { name: "Идеи" });
    await user.click(
      within(ideas).getByRole("button", { name: "Изменить: название части «Идеи»" }),
    );
    const title = within(ideas).getByRole("textbox", { name: "название части «Идеи»" });
    await user.type(title, " на потом{Enter}");
    expect(await screen.findByRole("region", { name: "Идеи на потом" })).toBeInTheDocument();
  });

  it("предлагает перенести пустые планы из документа", async () => {
    resetRoadmap(null);
    const { user } = renderApp("/roadmap");
    await user.click(await screen.findByRole("button", { name: "Перенести из docs/progress.md" }));
    expect(await screen.findByRole("list", { name: "Web UI: покупки" })).toBeInTheDocument();
    expect(await screen.findByText("Перенесено пунктов: 7")).toBeInTheDocument();
  });

  it("выгружает планы в Markdown", async () => {
    const { user } = renderApp("/roadmap");
    await user.click(await screen.findByRole("button", { name: "В Markdown" }));
    const text = await screen.findByRole("textbox", { name: "Планы в Markdown" });
    expect((text as HTMLTextAreaElement).value).toContain("## Что сделано");
  });

  it("сообщает об ошибке сервиса", async () => {
    server.use(
      http.get(apiUrl("/roadmap"), () =>
        HttpResponse.json({ detail: "База недоступна" }, { status: 400 }),
      ),
    );
    renderApp("/roadmap");
    expect(await screen.findByRole("alert")).toHaveTextContent("База недоступна");
  });

  it("читает отбор из адреса и не пишет в адрес значения по умолчанию", () => {
    expect(readFilters(new URLSearchParams("status=toString&sort=x"))).toEqual(DEFAULT_FILTERS);
    const filters = readFilters(new URLSearchParams("status=done&priority=none&hide=done&q=a"));
    expect(filters).toMatchObject({ status: "done", priority: "none", hideDone: true, query: "a" });
    expect(filterParams(filters)).toEqual({
      status: "done",
      priority: "none",
      hide: "done",
      q: "a",
    });
    expect(filterParams(DEFAULT_FILTERS)).toEqual({});
    const parts = mockRoadmap().parts as never;
    expect(visibleParts(parts, DEFAULT_FILTERS).flatMap(({ sections }) => sections)).toHaveLength(
      3,
    );
  });
});
