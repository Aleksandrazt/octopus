import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { mockProject, mockRoadmap } from "@/mocks/roadmap";
import { apiUrl } from "@/mocks/url";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

const DEMO = "Сайт-портфолио";

async function openDemo(tab = "plans") {
  const view = renderApp(`/projects/${mockProject(DEMO)?.id_}/${tab}`);
  await screen.findByRole("heading", { name: DEMO });
  return view;
}

const textsOf = (name: string) => mockProject(name)?.tasks.map((task) => task.text);

describe("проекты", () => {
  beforeEach(() => {
    localStorage.clear();
    Element.prototype.setPointerCapture ??= () => undefined;
  });

  it("показывает «Осьминога» и свои проекты с прогрессом", async () => {
    renderApp("/projects");
    const list = await screen.findByRole("list", { name: "Проекты" });
    const octopus = within(list).getByRole("link", { name: /Осьминог/ });
    expect(octopus).toHaveAttribute("href", "/center/plans");
    await waitFor(() => expect(octopus).toHaveTextContent("Планы: 2 из 4 · Открытых багов: 1"));
    expect(within(list).getByRole("link", { name: /Сайт-портфолио/ })).toHaveTextContent(
      "Планы: 1 из 2 · Открытых багов: 1",
    );
  });

  it("не показывает «0 из 0», пока планы «Осьминога» не загрузились", async () => {
    server.use(http.get(apiUrl("/roadmap"), () => new HttpResponse(null, { status: 500 })));
    renderApp("/projects");
    const list = await screen.findByRole("list", { name: "Проекты" });
    const octopus = within(list).getByRole("link", { name: /Осьминог/ });
    await waitFor(() => expect(octopus).toHaveTextContent("Планы не загрузились"), {
      timeout: 5000,
    });
    expect(octopus).not.toHaveTextContent("0 из 0");
  });

  it("создаёт проект, сразу открывает его и записывает в него план", async () => {
    const { user, router } = renderApp("/projects");
    await user.click(await screen.findByRole("button", { name: "Новый проект" }));
    const dialog = await screen.findByRole("dialog", { name: "Новый проект" });
    expect(within(dialog).getByRole("button", { name: "Создать" })).toBeDisabled();
    await user.type(within(dialog).getByRole("textbox"), "  Игра {Enter}");

    expect(await screen.findByRole("heading", { name: "Игра" })).toBeVisible();
    expect(router.state.location.pathname).toBe(`/projects/${mockProject("Игра")?.id_}`);
    // «Общее» развёрнуто сразу: в новом проекте больше нет частей
    expect(screen.getByRole("button", { name: "Общее" })).toHaveAttribute("aria-expanded", "true");

    await user.type(screen.getByRole("textbox", { name: "Новый пункт" }), "Прототип{Enter}");
    expect(await screen.findByRole("listitem", { name: "Прототип" })).toBeVisible();
    expect(textsOf("Игра")).toEqual(["Прототип"]);
    expect(mockRoadmap().tasks.map((task) => task.text)).not.toContain("Прототип");
  });

  it("переключает планы и баги, отмечает сделанное и возвращает удалённое в проект", async () => {
    const { user } = await openDemo();
    await user.click(screen.getByRole("link", { name: "Баги" }));
    await user.click(await screen.findByRole("button", { name: /Дизайн/ }));
    const bug = "Съезжает меню на телефоне";
    await user.click(screen.getByRole("button", { name: `Удалить: ${bug}` }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );
    await waitFor(() => expect(textsOf(DEMO)).not.toContain(bug));
    await user.click(await screen.findByRole("button", { name: "Вернуть" }));

    const row = await screen.findByRole("listitem", { name: bug });
    await user.click(within(row).getByRole("checkbox", { name: "Отметить сделанным" }));
    await waitFor(() =>
      expect(mockProject(DEMO)?.tasks.find((task) => task.text === bug)?.done).toBe(true),
    );
  });

  it("добавляет, переименовывает и удаляет части, записи переезжают в «Общее»", async () => {
    const { user } = await openDemo();
    await user.click(screen.getByRole("button", { name: "Части" }));
    const dialog = await screen.findByRole("dialog", { name: "Части проекта" });
    const field = within(dialog).getByRole("textbox", { name: "Новая часть" });
    await user.type(field, "Бэкенд{Enter}");
    expect(await within(dialog).findByText("Бэкенд")).toBeVisible();
    expect(field).toHaveValue("");

    await user.click(within(dialog).getByRole("button", { name: "Изменить: часть «Бэкенд»" }));
    const title = within(dialog).getByRole("textbox", { name: "часть «Бэкенд»" });
    await user.clear(title);
    await user.type(title, "Сервер{Enter}");
    expect(await within(dialog).findByText("Сервер")).toBeVisible();
    expect(
      within(dialog).queryByRole("button", { name: "Удалить часть «Общее»" }),
    ).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Удалить часть «Дизайн»" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );
    await waitFor(() =>
      expect(mockProject(DEMO)?.areas.map((area) => area.title)).toEqual(["Общее", "Сервер"]),
    );
    expect(new Set(mockProject(DEMO)?.tasks.map((task) => task.area))).toEqual(
      new Set(["general"]),
    );
  });

  it("Esc отменяет только правку названия части, окно остаётся", async () => {
    const { user } = await openDemo();
    await user.click(screen.getByRole("button", { name: "Части" }));
    const dialog = await screen.findByRole("dialog", { name: "Части проекта" });
    const pencil = within(dialog).getByRole("button", { name: "Изменить: часть «Дизайн»" });
    expect(pencil).not.toHaveClass("opacity-0");
    await user.click(pencil);
    await user.type(within(dialog).getByRole("textbox", { name: "часть «Дизайн»" }), "ер{Escape}");
    expect(dialog).toBeVisible();
    expect(within(dialog).getByText("Дизайн")).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("переименовывает и удаляет проект", async () => {
    const { user, router } = await openDemo();
    await user.click(screen.getByRole("button", { name: "Переименовать проект" }));
    const field = within(await screen.findByRole("dialog")).getByRole("textbox");
    await user.clear(field);
    await user.type(field, "Лендинг{Enter}");
    expect(await screen.findByRole("heading", { name: "Лендинг" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Удалить проект" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Удалить проект?" });
    expect(confirm).toHaveTextContent("«Лендинг»");
    await user.click(within(confirm).getByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/projects"));
    expect(mockProject("Лендинг")).toBeUndefined();
  });

  it("копирует в Markdown именно проект", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const { user } = await openDemo();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await user.click(screen.getByRole("button", { name: "Копировать в Markdown" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`# ${DEMO}\n`));
  });

  it("объясняет, что проекта нет, и уводит с неизвестной вкладки", async () => {
    const missing = "00000000-0000-4000-8000-000000000000";
    const { router } = renderApp(`/projects/${missing}/unknown`);
    expect(await screen.findByText("Проект не найден")).toBeVisible();
    // «constructor» есть у любого объекта: такая вкладка не должна ронять страницу
    await router.navigate(`/projects/${missing}/constructor`);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/projects/${missing}`));
    expect(router.state.location.pathname).toBe(`/projects/${missing}`);
    const back = await screen.findByRole("link", { name: "Все проекты" });
    expect(back).toHaveAttribute("href", "/projects");
  });
});
