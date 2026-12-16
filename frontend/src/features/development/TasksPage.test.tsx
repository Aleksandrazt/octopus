import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  mockProject,
  mockRun,
  mockTask,
  resetDevelopment,
  resetDevelopmentWorkspace,
  startedRuns,
} from "@/mocks/development";
import { apiUrl } from "@/mocks/url";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

const taskList = () => screen.findByRole("list", { name: "Задачи" });

async function taskTitles(): Promise<string[]> {
  const list = await taskList();
  await waitFor(() => expect(within(list).queryAllByRole("link").length).toBeGreaterThan(0));
  return within(list)
    .getAllByRole("link")
    .map((link) => link.querySelector("span.flex-1")?.textContent ?? "");
}

const folders = () => screen.getByRole("navigation", { name: "Проекты Битрикс24" });

/** Ждёт, пока доска загрузится и в папках появится проект «Сайт» */
async function boardLoaded() {
  const nav = await screen.findByRole("navigation", { name: "Проекты Битрикс24" });
  return within(nav).findByRole("button", { name: /Сайт/ });
}

const allChecked = (boxes: HTMLElement[], checked: boolean) =>
  boxes.every((box) => (box as HTMLInputElement).checked === checked);

describe("задачи Битрикс24", () => {
  it("по умолчанию показывает задачи в работе, где я исполнитель, по важности", async () => {
    const { router } = renderApp("/development");

    await waitFor(() => expect(router.state.location.pathname).toBe("/development/tasks"));
    expect(await taskTitles()).toEqual([
      "Экспорт отчёта в Excel",
      "Логи запросов к API",
      "Поправить вёрстку формы",
      "Обновить зависимости",
    ]);
    expect(screen.getByRole("img", { name: "Высокий приоритет" })).toBeInTheDocument();
    const nav = folders();
    expect(within(nav).getByRole("button", { name: /Все задачи\s*4/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(
      within(nav).getByRole("button", { name: /Бэкенд.*Репозиторий не связан\s*1/ }),
    ).toBeInTheDocument();
    expect(
      within(nav).getByRole("button", { name: /Сайт.*site-frontend\s*2/ }),
    ).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: /Без проекта\s*1/ })).toBeInTheDocument();
  });

  it("раскладывает по папкам, ищет, сортирует и меняет статус и роль", async () => {
    const { user, router } = renderApp("/development/tasks");
    await boardLoaded();

    await user.click(within(folders()).getByRole("button", { name: /Сайт/ }));
    expect(await taskTitles()).toEqual(["Экспорт отчёта в Excel", "Поправить вёрстку формы"]);
    expect(router.state.location.search).toBe("?folder=7");

    await user.selectOptions(screen.getByRole("combobox", { name: "Сортировка" }), "deadline");
    expect(await taskTitles()).toEqual(["Экспорт отчёта в Excel", "Поправить вёрстку формы"]);

    await user.click(within(folders()).getByRole("button", { name: /Все задачи/ }));
    await user.type(screen.getByRole("textbox", { name: "Поиск задач" }), "логи");
    expect(await taskTitles()).toEqual(["Логи запросов к API"]);
    await user.clear(screen.getByRole("textbox", { name: "Поиск задач" }));

    await user.selectOptions(screen.getByRole("combobox", { name: "Статус" }), "all");
    await waitFor(async () => expect(await taskTitles()).toContain("Закрытая задача"));
    expect(screen.getAllByText("Завершена").length).toBeGreaterThan(0);

    await user.selectOptions(screen.getByRole("combobox", { name: "Роль" }), "auditor");
    await waitFor(async () => expect(await taskTitles()).toEqual(["Проверить отчёт коллеги"]));

    await user.selectOptions(screen.getByRole("combobox", { name: "Статус" }), "deferred");
    expect(await screen.findByText("Задач по этим фильтрам нет.")).toBeInTheDocument();
    expect(router.state.location.search).toContain("status=deferred");
    expect(router.state.location.search).toContain("role=auditor");
  });

  it("открывает задачу и передаёт в разработку выбранные комментарии и указания", async () => {
    const { user } = renderApp("/development/tasks?folder=7");

    await user.click(await screen.findByRole("link", { name: /Экспорт отчёта в Excel/ }));

    const article = await screen.findByRole("article");
    const card = within(article);
    expect(
      await card.findByRole("heading", { name: "Экспорт отчёта в Excel" }),
    ).toBeInTheDocument();
    expect(card.getByText("экспорт").tagName).toBe("STRONG");
    expect(card.getByRole("link", { name: "ссылка" })).toHaveAttribute(
      "href",
      "https://example.com/mock",
    );
    expect(card.getByText("Высокий")).toBeInTheDocument();
    expect(card.getByText("Постановщик").nextElementSibling).toHaveTextContent("Иван Петров");
    expect(await card.findByText("Ок, сделаю")).toBeInTheDocument();
    expect(card.getByRole("combobox", { name: "Репозиторий" })).toHaveDisplayValue("site-frontend");

    await user.click(card.getByRole("checkbox", { name: "Передать комментарий Иван Петров" }));
    await user.click(card.getByRole("checkbox", { name: "Передать описание" }));
    await user.type(card.getByRole("textbox", { name: "Указания исполнителю" }), "Без миграций");
    expect(
      card.getByText(/Передаётся: название, комментарии: 1, твои указания/),
    ).toBeInTheDocument();

    await user.click(card.getByRole("button", { name: "Запустить разработку" }));

    const link = await card.findByRole("link", { name: /Запуск принят/ });
    expect(startedRuns).toHaveLength(1);
    const [run] = startedRuns;
    expect(link).toHaveAttribute("href", `/development/runs/${run?.id}`);
    expect(run?.body).toEqual({
      project_id: expect.any(String),
      bitrix_task_id: 101,
      instructions: "Без миграций",
      include_description: false,
      comment_ids: [501],
      confirmed: true,
    });
  });

  it("выбирает все комментарии и снимает выбор одной кнопкой", async () => {
    const { user } = renderApp("/development/tasks/101");
    const card = within(await screen.findByRole("article"));

    await user.click(await card.findByRole("button", { name: "Выбрать все" }));
    expect(allChecked(card.getAllByRole("checkbox", { name: /Передать комментарий/ }), true)).toBe(
      true,
    );
    await user.click(card.getByRole("button", { name: "Снять все" }));
    expect(allChecked(card.getAllByRole("checkbox", { name: /Передать комментарий/ }), false)).toBe(
      true,
    );
  });

  it("предлагает любой репозиторий, если проект задачи не связан", async () => {
    renderApp("/development/tasks/103");
    const card = within(await screen.findByRole("article"));

    expect(await card.findByText("Комментариев нет.")).toBeInTheDocument();
    expect(card.getByText("Описания нет.")).toBeInTheDocument();
    expect(card.getByRole("combobox", { name: "Репозиторий" })).toHaveDisplayValue("site-frontend");
    expect(card.getByRole("group", { name: "Репозитории" })).toBeInTheDocument();
  });

  it("зовёт добавить первый репозиторий, если их нет", async () => {
    resetDevelopment({ projects: [] });
    renderApp("/development/tasks/103");

    expect(await screen.findByRole("link", { name: "«Репозитории»" })).toHaveAttribute(
      "href",
      "/development/repos",
    );
  });

  it("показывает задачу без срока, проекта и людей", async () => {
    resetDevelopment({
      tasks: [mockTask({ id: 9, title: "Голая задача", creator: null, responsible: null })],
      projects: [mockProject({ name: "repo" })],
    });
    renderApp("/development/tasks/9");
    const card = within(await screen.findByRole("article"));

    expect(await card.findByText("не задан")).toBeInTheDocument();
    expect(card.getByText("без проекта")).toBeInTheDocument();
    expect(card.getAllByText("—")).toHaveLength(2);
  });

  it("сообщает об ошибках Битрикс24 в списке, карточке и комментариях", async () => {
    server.use(
      http.get(apiUrl("/bitrix/tasks/board"), () =>
        HttpResponse.json({ detail: "Не настроен входящий вебхук Битрикс24" }, { status: 503 }),
      ),
      http.get(apiUrl("/bitrix/tasks/:id/comments"), () =>
        HttpResponse.json({ detail: "Битрикс24 отклонил запрос задач" }, { status: 502 }),
      ),
    );
    renderApp("/development/tasks/101");

    expect(await screen.findByText("Не настроен входящий вебхук Битрикс24")).toBeInTheDocument();
    expect(await screen.findByText("Битрикс24 отклонил запрос задач")).toBeInTheDocument();
  });

  it("сообщает, что задача не найдена", async () => {
    renderApp("/development/tasks/999");

    expect(await screen.findByText("Задача Битрикс24 не найдена")).toHaveAttribute("role", "alert");
  });

  it("предупреждает об обрезанной выборке и обновляет задачи по кнопке", async () => {
    let calls = 0;
    server.use(
      http.get(apiUrl("/bitrix/tasks/board"), () => {
        calls += 1;
        return HttpResponse.json({ items: [], groups: [], truncated: true });
      }),
    );
    const { user } = renderApp("/development/tasks");

    expect(await screen.findByText(/Задач больше 500/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Обновить задачи" }));
    await waitFor(() => expect(calls).toBe(2));
  });

  it("выбирает проект из списка на узком экране", async () => {
    const { user, router } = renderApp("/development/tasks");
    await boardLoaded();

    await user.selectOptions(screen.getByRole("combobox", { name: "Проект" }), "none");

    expect(await taskTitles()).toEqual(["Обновить зависимости"]);
    expect(router.state.location.search).toBe("?folder=none");
  });

  it("показывает прошлые запуски по задаче со ссылкой на ход работы", async () => {
    const run = mockRun({ project_id: crypto.randomUUID(), bitrix_task_id: 101 });
    resetDevelopmentWorkspace({
      runs: [run, mockRun({ project_id: run.project_id, bitrix_task_id: 5 })],
    });
    renderApp("/development/tasks/101");

    const section = within(await screen.findByRole("region", { name: "Запуски по задаче" }));
    const links = section.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", `/development/runs/${run.run_id}`);
    expect(section.getByText("Ждёт тебя")).toBeInTheDocument();
  });
});
