import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { mockRoadmap } from "@/mocks/roadmap";
import { apiUrl } from "@/mocks/url";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

import { isShowFilter, visibleSections } from "./progress";

function sectionTitles() {
  return [...document.querySelectorAll("main details summary")].map(
    (summary) => summary.querySelector(".font-medium")?.textContent,
  );
}

describe("планы проекта", () => {
  it("показывает общий прогресс, этапы и разделы с пунктами", async () => {
    renderApp("/roadmap");

    expect(
      await screen.findByRole("heading", { name: "Этапы и прогресс «Дирижёра»" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Обновлено: 15 декабря 2026 года")).toBeInTheDocument();
    const summary = screen.getByRole("region", { name: "Общий прогресс" });
    expect(summary).toHaveTextContent("Сделано 3 из 6 пунктов · 50%");
    expect(within(summary).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
    expect(screen.getByRole("region", { name: "Карта этапов" })).toHaveTextContent(
      "6. Новые личные модули",
    );

    const plans = screen.getByRole("region", { name: "Планы развития" });
    expect(within(plans).getByText("0 из 2")).toBeInTheDocument();
    expect(within(plans).queryByText("Только текст")).not.toBeInTheDocument();
    expect(screen.getByRole("listitem", { name: "Не сделано: Экспорт в `CSV`" })).toContainHTML(
      "<code",
    );
    expect(within(plans).getByText("Впереди")).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Что сделано" })).getByText("В работе"),
    ).toBeInTheDocument();
  });

  it("сворачивает сделанные разделы и отбирает по состоянию через адрес", async () => {
    const { user, router } = renderApp("/roadmap");

    const diary = await screen.findByText("Web UI: дневник");
    expect(diary.closest("details")).not.toHaveAttribute("open");
    expect(screen.getByText("Web UI: покупки").closest("details")).toHaveAttribute("open");

    await user.click(screen.getByRole("button", { name: "Впереди" }));
    expect(router.state.location.search).toBe("?show=planned");
    expect(sectionTitles()).toEqual(["Списки дел на день с ChatGPT"]);
    expect(screen.queryByRole("region", { name: "Что сделано" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Сделано" }));
    expect(sectionTitles()).toEqual(["Web UI: дневник"]);

    await user.click(screen.getByRole("button", { name: "Все" }));
    expect(router.state.location.search).toBe("");
    expect(sectionTitles()).toHaveLength(3);
  });

  it("сообщает, что разделов под отбор нет, и об ошибке сервиса", async () => {
    const roadmap = mockRoadmap();
    server.use(
      http.get(apiUrl("/roadmap"), () =>
        HttpResponse.json({ ...roadmap, stages: [], updated: null }),
      ),
    );
    renderApp("/roadmap?show=in_progress");
    await screen.findByText("Web UI: покупки");
    expect(screen.queryByRole("region", { name: "Карта этапов" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Обновлено/)).not.toBeInTheDocument();

    server.use(http.get(apiUrl("/roadmap"), () => HttpResponse.json({ ...roadmap, parts: [] })));
    const second = renderApp("/roadmap");
    await waitFor(() =>
      expect(within(second.container).getByText("Таких разделов нет")).toBeInTheDocument(),
    );

    server.use(
      http.get(apiUrl("/roadmap"), () =>
        HttpResponse.json({ detail: "Документ планов недоступен" }, { status: 400 }),
      ),
    );
    const third = renderApp("/roadmap");
    expect(await within(third.container).findByRole("alert")).toHaveTextContent(
      "Документ планов недоступен",
    );
  });

  it("проверяет значение отбора и пропускает текстовые разделы", () => {
    expect(isShowFilter("done")).toBe(true);
    expect(isShowFilter("toString")).toBe(false);
    expect(isShowFilter(null)).toBe(false);
    const sections = mockRoadmap().parts[1]?.sections ?? [];
    expect(visibleSections(sections as never, "all").map(({ title }) => title)).toEqual([
      "Списки дел на день с ChatGPT",
    ]);
  });
});
