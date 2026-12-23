import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { developmentTaskMarks, mockProject, mockTask, resetDevelopment } from "@/mocks/development";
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
  it("по умолчанию показывает задачи в работе со сроком, где я исполнитель, по важности", async () => {
    const { router } = renderApp("/development");

    await waitFor(() => expect(router.state.location.pathname).toBe("/development/tasks"));
    expect(await taskTitles()).toEqual([
      "Экспорт отчёта в Excel",
      "Логи запросов к API",
      "Поправить вёрстку формы",
    ]);
    expect(screen.getByRole("img", { name: "Высокий приоритет" })).toBeInTheDocument();
    const nav = folders();
    expect(within(nav).getByRole("button", { name: /Все задачи\s*3/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(
      within(nav).getByRole("button", { name: /Бэкенд.*Репозиторий не связан\s*1/ }),
    ).toBeInTheDocument();
    expect(
      within(nav).getByRole("button", { name: /Сайт.*site-frontend\s*2/ }),
    ).toBeInTheDocument();
  });

  it("с задачами без срока показывает и ждущие выполнения", async () => {
    renderApp("/development/tasks?deadline=any");
    expect(await taskTitles()).toEqual([
      "Экспорт отчёта в Excel",
      "Логи запросов к API",
      "Поправить вёрстку формы",
      // Ждёт выполнения: в Битрикс24 такие задачи тоже в работе
      "Ревью миграций",
      "Обновить зависимости",
    ]);
    expect(within(folders()).getByRole("button", { name: /Без проекта\s*1/ })).toBeInTheDocument();
  });

  it("раскладывает по папкам, ищет, сортирует и меняет статус и роль", async () => {
    const { user, router } = renderApp("/development/tasks?deadline=any");
    await boardLoaded();

    await user.click(within(folders()).getByRole("button", { name: /Сайт/ }));
    expect(await taskTitles()).toEqual(["Экспорт отчёта в Excel", "Поправить вёрстку формы"]);
    expect(router.state.location.search).toBe("?deadline=any&folder=7");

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
    expect(await screen.findByText("Задач нет")).toBeInTheDocument();
    expect(router.state.location.search).toContain("status=deferred");
    expect(router.state.location.search).toContain("role=auditor");
  });

  it("открывает задачу и копирует для Claude выбранные комментарии и указания", async () => {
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
    await user.type(card.getByRole("textbox", { name: "Указания для Claude" }), "Без миграций");
    await user.click(card.getByText("Что будет скопировано"));
    const preview = card.getByLabelText("Текст для Claude");
    expect(preview).toHaveTextContent("# Задача #101: Экспорт отчёта в Excel");
    expect(preview).toHaveTextContent("site-frontend — `F:\\Code\\site`");
    expect(preview).toHaveTextContent("### Иван Петров");
    expect(preview).not.toHaveTextContent("## Описание");

    await user.click(card.getByRole("button", { name: "Скопировать для Claude" }));

    expect(await screen.findByText("Скопировано для Claude")).toBeInTheDocument();
    const copied = await navigator.clipboard.readText();
    expect(copied).toBe(preview.textContent);
    expect(copied).toContain("Добавь ещё колонку *Сумма*");
    expect(copied).toContain("## Указания\n\nБез миграций\n");
    expect(copied).not.toContain("Ок, сделаю");
  });

  it("показывает вложения комментария: картинки листаются, файл скачивается", async () => {
    const { user } = renderApp("/development/tasks/101");

    const files = within(await screen.findByRole("list", { name: "Вложения" }));
    expect(files.getByRole("img", { name: "макет.png" })).toHaveAttribute(
      "src",
      expect.stringMatching(/\/bitrix\/files\/71\/content$/),
    );
    const sheet = files.getByRole("link", { name: "смета.xlsx" });
    expect(sheet).toHaveAttribute("download", "смета.xlsx");
    expect(sheet).toHaveAttribute("href", expect.stringMatching(/\/bitrix\/files\/73\/content$/));

    await user.click(files.getByRole("link", { name: "макет-2.png" }));
    const viewer = await screen.findByRole("dialog");
    expect(within(viewer).getByText("2 / 2")).toBeInTheDocument();
    expect(within(viewer).getByRole("img", { name: "макет-2.png" })).toBeInTheDocument();
  });

  it("повторяет загрузку картинки, а после второго сбоя оставляет ссылку на скачивание", async () => {
    renderApp("/development/tasks/101");

    const first = await screen.findByRole("img", { name: "макет.png" });
    fireEvent.error(first);
    await waitFor(() => expect(screen.getByRole("img", { name: "макет.png" })).not.toBe(first), {
      timeout: 4000,
    });
    fireEvent.error(screen.getByRole("img", { name: "макет.png" }));

    expect(await screen.findByRole("link", { name: "макет.png" })).toHaveAttribute(
      "download",
      "макет.png",
    );
    expect(screen.queryByRole("img", { name: "макет.png" })).not.toBeInTheDocument();
  });

  it("не даёт копировать, пока ничего не выбрано, и позволяет не указывать репозиторий", async () => {
    const { user } = renderApp("/development/tasks/101");
    const card = within(await screen.findByRole("article"));
    await card.findByText("Ок, сделаю");
    const copy = card.getByRole("button", { name: "Скопировать для Claude" });
    expect(copy).toBeEnabled();

    await user.click(card.getByRole("checkbox", { name: "Передать описание" }));
    expect(copy).toBeDisabled();
    await user.type(card.getByRole("textbox", { name: "Указания для Claude" }), "Глянь");
    expect(copy).toBeEnabled();

    await user.selectOptions(card.getByRole("combobox", { name: "Репозиторий" }), "");
    expect(card.getByLabelText("Текст для Claude")).not.toHaveTextContent("## Репозиторий");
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

  it("предлагает любой репозиторий, но не выбирает его, если проект задачи не связан", async () => {
    renderApp("/development/tasks/103");
    const card = within(await screen.findByRole("article"));

    expect(await card.findByText("Комментариев нет.")).toBeInTheDocument();
    expect(card.getByText("Описания нет.")).toBeInTheDocument();
    expect(card.getByRole("combobox", { name: "Репозиторий" })).toHaveDisplayValue("Не указывать");
    expect(card.getByRole("group", { name: "Репозитории" })).toBeInTheDocument();
    expect(card.getByRole("button", { name: "Скопировать для Claude" })).toBeDisabled();
  });

  it("зовёт добавить первый репозиторий, если их нет", async () => {
    resetDevelopment({ projects: [] });
    renderApp("/development/tasks/103");

    expect(await screen.findByRole("link", { name: "«Репозитории»" })).toHaveAttribute(
      "href",
      "/development/repos",
    );
  });

  it("отмечает свою очередь задачи и поднимает её в списке", async () => {
    const soon = new Date(Date.now() + 86_400_000).toISOString();
    resetDevelopment({
      tasks: [
        mockTask({ id: 1, title: "Первая", priority: 2, deadline: soon }),
        mockTask({ id: 2, title: "Вторая", priority: 1, deadline: soon }),
        mockTask({ id: 3, title: "Третья", priority: 0, deadline: soon }),
      ],
      projects: [mockProject({ name: "repo" })],
      marks: { 1: "paused" },
    });
    const { user } = renderApp("/development/tasks/3");
    expect(await taskTitles()).toEqual(["Вторая", "Третья", "Первая"]);
    const list = await taskList();
    expect(within(list).getByText("На паузе")).toBeInTheDocument();

    const queue = within(await screen.findByRole("group", { name: "Моя очередь" }));
    await user.click(queue.getByRole("button", { name: "Делаю сейчас" }));
    await waitFor(() => expect(developmentTaskMarks().get(3)).toBe("now"));
    expect(queue.getByRole("button", { name: "Делаю сейчас" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(await taskTitles()).toEqual(["Третья", "Вторая", "Первая"]);

    // Пока отметка сохраняется, другие кнопки очереди недоступны
    await waitFor(() => expect(queue.getByRole("button", { name: "Дальше" })).toBeEnabled());
    await user.click(queue.getByRole("button", { name: "Делаю сейчас" }));
    await waitFor(() => expect(developmentTaskMarks().has(3)).toBe(false));
  });

  it("сообщает, что очередь не загрузилась, и показывает задачи без неё", async () => {
    server.use(
      http.get(apiUrl("/task-marks"), () =>
        HttpResponse.json({ detail: "Development недоступен" }, { status: 503 }),
      ),
    );
    resetDevelopment({
      tasks: [mockTask({ id: 1, title: "Со сроком", deadline: new Date().toISOString() })],
      projects: [mockProject({ name: "repo" })],
    });
    renderApp("/development/tasks");
    expect(await taskTitles()).toEqual(["Со сроком"]);
    expect(await screen.findByText(/Моя очередь не загрузилась/)).toBeInTheDocument();
  });

  it("пропускает незнакомую очередь и сохраняет остальные отметки", async () => {
    const at = new Date().toISOString();
    server.use(
      http.get(apiUrl("/task-marks"), () =>
        HttpResponse.json({
          items: [
            { task_id: 1, queue: "someday", updated_at: at },
            { task_id: 2, queue: "paused", updated_at: at },
          ],
        }),
      ),
    );
    resetDevelopment({
      tasks: [
        mockTask({ id: 1, title: "Первая", deadline: at }),
        mockTask({ id: 2, title: "Вторая", deadline: at }),
      ],
      projects: [mockProject({ name: "repo" })],
    });
    renderApp("/development/tasks");
    expect(await taskTitles()).toEqual(["Первая", "Вторая"]);
    expect(within(await taskList()).getAllByText("На паузе")).toHaveLength(1);
    expect(screen.queryByText(/Моя очередь не загрузилась/)).not.toBeInTheDocument();
  });

  it("по умолчанию скрывает задачи без срока, галочка показывает их", async () => {
    resetDevelopment({
      tasks: [
        mockTask({ id: 1, title: "Со сроком", deadline: new Date().toISOString() }),
        mockTask({ id: 2, title: "Без срока", deadline: null }),
      ],
      projects: [mockProject({ name: "repo" })],
    });
    const { user } = renderApp("/development/tasks");
    const hide = await screen.findByRole("checkbox", { name: /Скрыть задачи без срока/ });
    expect(hide).toBeChecked();
    expect(await taskTitles()).toEqual(["Со сроком"]);
    await user.click(hide);
    await waitFor(async () => expect(await taskTitles()).toEqual(["Со сроком", "Без срока"]));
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

  it("без вебхука вместо колонок показывает, как подключить Битрикс24", async () => {
    server.use(
      http.get(apiUrl("/bitrix/tasks/board"), () =>
        HttpResponse.json(
          { detail: "Не настроен входящий вебхук Битрикс24", code: "bitrix_not_configured" },
          { status: 503 },
        ),
      ),
    );
    const { user } = renderApp("/development/tasks");

    expect(await screen.findByText("Битрикс24 не подключён")).toBeInTheDocument();
    expect(screen.getByText("bitrix.webhook_url")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Открыть учётные данные" })).toHaveAttribute(
      "href",
      "/credentials",
    );
    expect(screen.queryByRole("navigation", { name: "Проекты Битрикс24" })).not.toBeInTheDocument();
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "Проверить снова" }));
    expect(await taskList()).toBeInTheDocument();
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

  it("на планшете отдаёт открытой задаче всю ширину, а список показывает с lg", async () => {
    renderApp("/development/tasks/101");

    await screen.findByRole("link", { name: /К списку/u });
    const list = screen.getByRole("list", { name: "Задачи" }).closest(".flex-col.border-line");
    // Рядом с меню приложения на 768 px список и карточка вместе не помещаются
    expect(list).toHaveClass("hidden", "lg:flex");
    expect(screen.getByRole("link", { name: /К списку/u })).toHaveClass("lg:hidden");
  });

  it("сообщает, что задача не найдена, и не повторяет запрос", async () => {
    let calls = 0;
    server.events.on("request:start", ({ request }) => {
      if (new URL(request.url).pathname.endsWith("/bitrix/tasks/999")) calls += 1;
    });
    renderApp("/development/tasks/999");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Задача не найдена");
    expect(alert).toHaveTextContent("Задача Битрикс24 не найдена");
    expect(calls).toBe(1);
    server.events.removeAllListeners("request:start");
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
    const { user, router } = renderApp("/development/tasks?deadline=any");
    await boardLoaded();

    await user.selectOptions(screen.getByRole("combobox", { name: "Проект" }), "none");

    expect(await taskTitles()).toEqual(["Обновить зависимости"]);
    expect(router.state.location.search).toBe("?deadline=any&folder=none");
  });
});
