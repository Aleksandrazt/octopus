import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { mockProject, resetDevelopment, workerHandlers } from "@/mocks/development";
import { apiUrl } from "@/mocks/url";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

const repoList = () => screen.findByRole("list", { name: "Репозитории" });

describe("репозитории", () => {
  it("показывает репозитории с ветками и связанными проектами Битрикс24", async () => {
    resetDevelopment({
      projects: [
        mockProject({
          name: "api",
          local_path: "/srv/api",
          repository: "git@github.com:me/api.git",
          bitrix_groups: [
            { id: 9, name: "Бэкенд" },
            { id: 15, name: "" },
          ],
        }),
        mockProject({ name: "scratch" }),
      ],
    });
    renderApp("/development/repos");

    const list = within(await repoList());
    expect(await list.findByText("api")).toBeInTheDocument();
    expect(list.getByText("/srv/api")).toBeInTheDocument();
    expect(list.getByText("· git@github.com:me/api.git")).toBeInTheDocument();
    expect(list.getByText("Бэкенд")).toBeInTheDocument();
    expect(list.getByText("Проект 15")).toBeInTheDocument();
    expect(list.getByText("Не связан с проектами Битрикс24")).toBeInTheDocument();
  });

  it("добавляет репозиторий и связывает его с проектами Битрикс24", async () => {
    resetDevelopment({ projects: [] });
    const { user } = renderApp("/development/repos");
    expect(await screen.findByText("Репозиториев пока нет")).toBeInTheDocument();

    // Кнопка есть и в заголовке, и в пустом состоянии: берём ту, что в пустом состоянии
    await user.click(
      screen.getAllByRole("button", { name: "Добавить репозиторий" })[1] as HTMLElement,
    );
    const dialog = within(await screen.findByRole("dialog", { name: "Новый репозиторий" }));
    await user.click(dialog.getByRole("button", { name: "Добавить" }));
    expect(dialog.getByRole("textbox", { name: "Название" })).toHaveAttribute(
      "aria-invalid",
      "true",
    );

    await user.type(dialog.getByRole("textbox", { name: "Название" }), "mobile");
    await user.type(dialog.getByRole("textbox", { name: "Папка с кодом" }), "code/mobile");
    await user.click(dialog.getByRole("button", { name: "Добавить" }));
    expect(await dialog.findByText(/Нужен абсолютный путь/)).toBeInTheDocument();

    await user.clear(dialog.getByRole("textbox", { name: "Папка с кодом" }));
    await user.type(dialog.getByRole("textbox", { name: "Папка с кодом" }), "F:\\Code\\mobile");
    await user.type(dialog.getByRole("textbox", { name: "Найти проект Битрикс24" }), "моб");
    await user.click(await dialog.findByRole("checkbox", { name: "Мобильное приложение" }));
    expect(dialog.getByText(/выбрано 1/)).toBeInTheDocument();
    await user.clear(dialog.getByRole("textbox", { name: "Найти проект Битрикс24" }));
    await user.type(dialog.getByRole("textbox", { name: "Найти проект Битрикс24" }), "нет такого");
    expect(dialog.getByText("Ничего не найдено")).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Добавить" }));

    const list = within(await repoList());
    expect(await list.findByText("mobile")).toBeInTheDocument();
    expect(list.getByText("Мобильное приложение")).toBeInTheDocument();
    expect(list.getByText("F:\\Code\\mobile")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("меняет ветку и набор проектов, сохраняя связь, которой нет на портале", async () => {
    resetDevelopment({
      projects: [
        mockProject({
          name: "site",
          bitrix_groups: [
            { id: 7, name: "Сайт" },
            { id: 44, name: "Архивный" },
          ],
        }),
      ],
    });
    const { user } = renderApp("/development/repos");

    await user.click(await screen.findByRole("button", { name: "Изменить site" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Репозиторий" }));
    expect(await dialog.findByRole("checkbox", { name: "Архивный" })).toBeChecked();
    await user.click(dialog.getByRole("checkbox", { name: "Сайт" }));
    await user.click(dialog.getByRole("checkbox", { name: "Бэкенд" }));
    const branch = dialog.getByRole("textbox", { name: "Основная ветка" });
    await user.clear(branch);
    await user.type(branch, "develop");
    await user.click(dialog.getByRole("button", { name: "Сохранить" }));

    const list = within(await repoList());
    await waitFor(() => expect(list.getByText("develop")).toBeInTheDocument());
    expect(list.getByText("Бэкенд")).toBeInTheDocument();
    expect(list.getByText("Архивный")).toBeInTheDocument();
    expect(list.queryByText("Сайт")).not.toBeInTheDocument();
  });

  it("закрывает окно без сохранения", async () => {
    const { user } = renderApp("/development/repos");

    await user.click(await screen.findByRole("button", { name: "Добавить репозиторий" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Отмена" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("без вебхука объясняет, что проекты Битрикс24 можно связать позже", async () => {
    server.use(
      http.get(apiUrl("/bitrix/groups"), () =>
        HttpResponse.json(
          { detail: "Не настроен входящий вебхук Битрикс24", code: "bitrix_not_configured" },
          { status: 503 },
        ),
      ),
    );
    resetDevelopment({ projects: [] });
    const { user } = renderApp("/development/repos");

    await user.click(
      (await screen.findAllByRole("button", { name: "Добавить репозиторий" }))[0] as HTMLElement,
    );
    const dialog = within(await screen.findByRole("dialog", { name: "Новый репозиторий" }));
    expect(await dialog.findByText("Битрикс24 не подключён")).toBeInTheDocument();
    expect(dialog.getByText(/сохранить и без них/u)).toBeInTheDocument();
    // Пустая рамка списка проектов не рисуется
    expect(dialog.queryByRole("list")).not.toBeInTheDocument();
  });

  it("выбирает папку в обзоре и подставляет название, remote и ветку", async () => {
    resetDevelopment({ projects: [] });
    const { user } = renderApp("/development/repos");
    await user.click(
      (await screen.findAllByRole("button", { name: "Добавить репозиторий" }))[0] as HTMLElement,
    );
    const dialog = within(await screen.findByRole("dialog", { name: "Новый репозиторий" }));

    await user.click(dialog.getByRole("button", { name: /Обзор/u }));
    const browser = within(await dialog.findByRole("region", { name: "Обзор папок" }));
    // Верхний уровень — папки с кодом этого устройства
    expect(await browser.findByRole("button", { name: "F:\\job" })).toBeInTheDocument();
    expect(browser.getByRole("button", { name: "На уровень выше" })).toBeDisabled();
    await user.click(browser.getByRole("button", { name: "F:\\Code" }));
    await user.click(await browser.findByRole("button", { name: "clients" }));
    expect(await browser.findByRole("button", { name: "shop" })).toBeInTheDocument();
    await user.click(browser.getByRole("button", { name: "На уровень выше" }));
    expect(await browser.findByRole("button", { name: "Выбрать site" })).toBeInTheDocument();
    await user.click(browser.getByRole("button", { name: "На уровень выше" }));
    expect(await browser.findByRole("button", { name: "F:\\job" })).toBeInTheDocument();
    await user.click(browser.getByRole("button", { name: "F:\\Code" }));
    await user.click(await browser.findByRole("button", { name: "Выбрать site" }));

    expect(dialog.queryByRole("region", { name: "Обзор папок" })).not.toBeInTheDocument();
    expect(dialog.getByRole("textbox", { name: /Папка с кодом/u })).toHaveValue("F:\\Code\\site");
    expect(dialog.getByRole("textbox", { name: /Название/u })).toHaveValue("site");
    await waitFor(() =>
      expect(dialog.getByRole("textbox", { name: /Удалённый репозиторий/u })).toHaveValue(
        "https://git.example/team/site.git",
      ),
    );
    expect(dialog.getByRole("textbox", { name: /Основная ветка/u })).toHaveValue("develop");
  });

  it("по введённому вручную пути подставляет remote и сообщает, если репозитория нет", async () => {
    resetDevelopment({ projects: [] });
    const { user } = renderApp("/development/repos");
    await user.click(
      (await screen.findAllByRole("button", { name: "Добавить репозиторий" }))[0] as HTMLElement,
    );
    const dialog = within(await screen.findByRole("dialog", { name: "Новый репозиторий" }));
    const path = dialog.getByRole("textbox", { name: /Папка с кодом/u });

    await user.type(path, "F:\\Code\\clients");
    await user.tab();
    expect(await dialog.findByText("В этой папке нет Git-репозитория")).toBeInTheDocument();

    await user.clear(path);
    await user.type(path, "F:\\Code\\octopus");
    await user.tab();
    await waitFor(() =>
      expect(dialog.getByRole("textbox", { name: /Удалённый репозиторий/u })).toHaveValue(
        "git@github.com:me/octopus.git",
      ),
    );
  });

  it("объясняет, что папки с кодом не подключены к Worker", async () => {
    resetDevelopment({ projects: [] });
    const { user } = renderApp("/development/repos");
    workerHandlers.set("code_folders", () => ({
      error: "Папки с кодом не подключены к Worker: перечисли их в CODE_ROOT_1, CODE_ROOT_2…",
    }));
    await user.click(
      (await screen.findAllByRole("button", { name: "Добавить репозиторий" }))[0] as HTMLElement,
    );
    const dialog = within(await screen.findByRole("dialog", { name: "Новый репозиторий" }));
    await user.click(dialog.getByRole("button", { name: /Обзор/u }));

    expect(await dialog.findByText("Папки не прочитались")).toBeInTheDocument();
    expect(dialog.getByText(/CODE_ROOT_1/u)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Скрыть обзор" }));
    expect(dialog.queryByRole("region", { name: "Обзор папок" })).not.toBeInTheDocument();
  });

  it("не сохраняет репозиторий с папкой, которой нет на компьютере", async () => {
    resetDevelopment({ projects: [] });
    const { user } = renderApp("/development/repos");
    workerHandlers.set("repository_info", () => ({ error: "Папка не найдена на компьютере" }));
    await user.click(
      (await screen.findAllByRole("button", { name: "Добавить репозиторий" }))[0] as HTMLElement,
    );
    const dialog = within(await screen.findByRole("dialog", { name: "Новый репозиторий" }));
    await user.type(dialog.getByRole("textbox", { name: "Название" }), "ghost");
    await user.type(dialog.getByRole("textbox", { name: "Папка с кодом" }), "Z:\\no\\such\\folder");
    await user.click(dialog.getByRole("button", { name: "Добавить" }));

    expect(await dialog.findByText("Папка не найдена на компьютере")).toBeInTheDocument();
    expect(dialog.getByRole("textbox", { name: "Папка с кодом" })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByRole("dialog", { name: "Новый репозиторий" })).toBeInTheDocument();
    expect(screen.getByText("Репозиториев пока нет")).toBeInTheDocument();
  });

  it("оставляет окно открытым, если сохранить не удалось", async () => {
    server.use(
      http.patch(apiUrl("/projects/:id"), () =>
        HttpResponse.json({ detail: "Проект не найден" }, { status: 404 }),
      ),
      http.get(apiUrl("/bitrix/groups"), () =>
        HttpResponse.json({ detail: "Битрикс24 недоступен" }, { status: 503 }),
      ),
    );
    const { user } = renderApp("/development/repos");

    await user.click(await screen.findByRole("button", { name: "Изменить site-frontend" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText("Битрикс24 недоступен")).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByText("Проект не найден")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("удаляет репозиторий после подтверждения", async () => {
    const { user } = renderApp("/development/repos");

    await user.click(await screen.findByRole("button", { name: "Удалить site-frontend" }));
    const confirm = within(await screen.findByRole("alertdialog"));
    expect(confirm.getByRole("heading", { name: "Удалить репозиторий?" })).toBeInTheDocument();
    expect(confirm.getByText("«site-frontend»")).toBeInTheDocument();
    expect(confirm.getByText(/Папка с кодом на диске не меняется/)).toBeInTheDocument();
    await user.click(confirm.getByRole("button", { name: "Удалить" }));

    expect(await screen.findByText("Репозиториев пока нет")).toBeInTheDocument();
    expect(await screen.findByText("Репозиторий удалён из приложения")).toBeInTheDocument();
  });

  it("сообщает об ошибке загрузки и удаления", async () => {
    server.use(
      http.post(apiUrl("/projects/bulk-delete"), () =>
        HttpResponse.json({ detail: "Development недоступен" }, { status: 503 }),
      ),
    );
    const { user } = renderApp("/development/repos");
    await user.click(await screen.findByRole("button", { name: "Удалить site-frontend" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );
    expect(await screen.findByText("Development недоступен")).toBeInTheDocument();
  });

  it("показывает ошибку списка репозиториев", async () => {
    server.use(
      http.get(apiUrl("/projects"), () =>
        HttpResponse.json({ detail: "Development недоступен" }, { status: 503 }),
      ),
    );
    renderApp("/development/repos");

    expect(await screen.findByRole("alert")).toHaveTextContent("Development недоступен");
  });
});
