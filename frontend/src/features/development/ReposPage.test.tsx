import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { mockProject, resetDevelopment } from "@/mocks/development";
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
    expect(await screen.findByText("Репозиториев пока нет.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Добавить репозиторий" }));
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
    expect(confirm.getByText(/Папка с кодом на диске не меняется/)).toBeInTheDocument();
    await user.click(confirm.getByRole("button", { name: "Удалить" }));

    expect(await screen.findByText("Репозиториев пока нет.")).toBeInTheDocument();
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
