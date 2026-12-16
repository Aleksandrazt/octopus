import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockSecret, resetSecrets } from "@/mocks/credentials";
import { renderApp } from "@/test/renderApp";

const CONNECTION = "ssh -p 2763 deploy@203.0.113.10";

const server = mockSecret({
  name: "Сервер",
  kind: "server",
  username: "deploy",
  value: "root-pass",
  fields: [{ name: "Строка подключения", value: CONNECTION }],
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function openNewForm() {
  resetSecrets([]);
  const rendered = renderApp("/credentials");
  await rendered.user.click(await screen.findByRole("button", { name: "Новая запись" }));
  return { ...rendered, dialog: await screen.findByRole("dialog") };
}

describe("виды записей", () => {
  it("меняет поля формы под вид записи", async () => {
    const { user, dialog } = await openNewForm();

    await user.selectOptions(within(dialog).getByLabelText("Вид"), "Вебхук");
    expect(within(dialog).getByLabelText("Адрес вебхука")).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Логин")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Сгенерировать пароль" })).toBeNull();

    await user.selectOptions(within(dialog).getByLabelText("Вид"), "API-ключ");
    expect(within(dialog).getByLabelText("Ключ")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Адрес API")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "+ Модель" })).toBeInTheDocument();
  });

  it("сохраняет API-ключ с доп. полями и показывает их в карточке", async () => {
    const { user, dialog } = await openNewForm();

    await user.type(within(dialog).getByLabelText("Название"), "DeepSeek");
    await user.selectOptions(within(dialog).getByLabelText("Вид"), "API-ключ");
    await user.type(within(dialog).getByLabelText("Ключ"), "sk-deep");
    await user.click(within(dialog).getByRole("button", { name: "+ Модель" }));
    expect(within(dialog).queryByRole("button", { name: "+ Модель" })).toBeNull();
    await user.type(within(dialog).getByLabelText("Значение поля 1"), "deepseek-flash");
    await user.click(within(dialog).getByRole("button", { name: "Поле" }));
    await user.type(within(dialog).getByLabelText("Название поля 2"), "Лишнее");
    await user.click(within(dialog).getByRole("button", { name: "Удалить поле 2" }));
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    await screen.findByRole("heading", { name: "DeepSeek" });
    expect(screen.getByText("Модель")).toBeInTheDocument();
    expect(screen.getByText("deepseek-flash")).toBeInTheDocument();
    expect(screen.queryByText("Лишнее")).not.toBeInTheDocument();
  });

  it("не сохраняет доп. поле без названия", async () => {
    const { user, dialog } = await openNewForm();

    await user.type(within(dialog).getByLabelText("Название"), "Почта");
    await user.type(within(dialog).getByLabelText("Пароль"), "mail-pass");
    await user.click(within(dialog).getByRole("button", { name: "Поле" }));
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    expect(await within(dialog).findByLabelText("Название поля 1")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("подсвечивает повтор названия доп. поля прямо в форме", async () => {
    const { user, dialog } = await openNewForm();

    await user.type(within(dialog).getByLabelText("Название"), "Почта");
    await user.type(within(dialog).getByLabelText("Пароль"), "mail-pass");
    await user.click(within(dialog).getByRole("button", { name: "+ Телефон" }));
    await user.click(within(dialog).getByRole("button", { name: "Поле" }));
    await user.type(within(dialog).getByLabelText("Название поля 2"), "Телефон");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    const repeated = await within(dialog).findByLabelText("Название поля 2");
    expect(repeated).toHaveAttribute("aria-invalid", "true");
    expect(repeated).toHaveAccessibleDescription("Такое поле уже есть");
    expect(within(dialog).getByLabelText("Название поля 1")).toHaveAttribute(
      "aria-invalid",
      "false",
    );
  });

  it("разбирает строку ssh на пользователя, хост и порт", async () => {
    const { user, dialog } = await openNewForm();

    await user.selectOptions(within(dialog).getByLabelText("Вид"), "Сервер");
    await user.click(within(dialog).getByRole("button", { name: "+ Строка подключения" }));
    await user.type(within(dialog).getByLabelText("Значение поля 1"), CONNECTION);
    await user.tab();

    expect(within(dialog).getByLabelText("Пользователь")).toHaveValue("deploy");
    expect(within(dialog).getByLabelText("Название поля 2")).toHaveValue("Хост");
    expect(within(dialog).getByLabelText("Значение поля 2")).toHaveValue("203.0.113.10");
    expect(within(dialog).getByLabelText("Значение поля 3")).toHaveValue("2763");
    expect(within(dialog).queryByRole("button", { name: "+ Порт" })).toBeNull();

    // Повторный выход из поля не дублирует хост и порт
    await user.click(within(dialog).getByLabelText("Значение поля 1"));
    await user.tab();
    expect(within(dialog).queryByLabelText("Значение поля 4")).toBeNull();
  });

  it("не трогает форму, если в поле не команда ssh", async () => {
    const { user, dialog } = await openNewForm();

    await user.selectOptions(within(dialog).getByLabelText("Вид"), "Сервер");
    await user.click(within(dialog).getByRole("button", { name: "+ Строка подключения" }));
    await user.type(within(dialog).getByLabelText("Значение поля 1"), "rdp://host");
    await user.tab();

    expect(within(dialog).getByLabelText("Пользователь")).toHaveValue("");
    expect(within(dialog).queryByLabelText("Значение поля 2")).toBeNull();
  });

  it("копирует строку подключения сервера прямо из списка", async () => {
    resetSecrets([server]);
    const { user } = renderApp("/credentials");

    const link = await screen.findByRole("link", { name: /Сервер/ });
    expect(within(link).getByText(CONNECTION)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Копировать строка подключения: Сервер" }));

    await expect(navigator.clipboard.readText()).resolves.toBe(CONNECTION);
    expect(await screen.findByText("Строка подключения: скопировано")).toBeInTheDocument();
  });

  it("показывает доп. поля сервера в карточке и копирует их", async () => {
    resetSecrets([server]);
    const { user } = renderApp(`/credentials/${server.id_}`);

    expect(await screen.findByText("Пароль администратора")).toBeInTheDocument();
    expect(screen.getByText("Пользователь")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Копировать: Строка подключения" }));
    await expect(navigator.clipboard.readText()).resolves.toBe(CONNECTION);
  });

  it("сохраняет ссылку без значения и требует адрес", async () => {
    const { user, dialog } = await openNewForm();

    await user.type(within(dialog).getByLabelText("Название"), "Вики");
    await user.selectOptions(within(dialog).getByLabelText("Вид"), "Ссылка");
    expect(within(dialog).queryByLabelText("Пароль")).toBeNull();
    expect(within(dialog).queryByRole("group", { name: "Доступ сервисам" })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    expect(await within(dialog).findByLabelText("Адрес")).toHaveAttribute("aria-invalid", "true");

    await user.type(within(dialog).getByLabelText("Адрес"), "https://wiki.example.com");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    await screen.findByRole("heading", { name: "Вики" });
    expect(screen.queryByRole("button", { name: "Показать" })).toBeNull();
    expect(screen.getByRole("link", { name: "https://wiki.example.com" })).toBeInTheDocument();
  });

  it("копирует адрес ссылки прямо из списка", async () => {
    const link = mockSecret({ name: "Вики", kind: "link", url: "https://wiki.example.com" });
    resetSecrets([link]);
    const { user } = renderApp("/credentials");

    await screen.findByRole("link", { name: /Вики/ });
    expect(screen.queryByRole("button", { name: "Копировать значение: Вики" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Копировать адрес: Вики" }));
    await expect(navigator.clipboard.readText()).resolves.toBe("https://wiki.example.com");
  });

  it("просит значение при переводе ссылки в другой вид", async () => {
    const link = mockSecret({ name: "Вики", kind: "link", url: "https://wiki.example.com" });
    resetSecrets([link]);
    const { user } = renderApp(`/credentials/${link.id_}`);

    await user.click(await screen.findByRole("button", { name: "Изменить" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Вид"), "Логин и пароль");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    expect(await within(dialog).findByLabelText("Пароль")).toHaveAttribute("aria-invalid", "true");
  });
});
