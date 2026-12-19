import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockSecret, resetSecrets } from "@/mocks/credentials";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

import type { Secret } from "./api";
import { COLLAPSED_GROUPS_KEY } from "./collapsedGroups";
import { groupSecrets, NO_GROUP } from "./grouping";

const portal = mockSecret({
  name: "Портал",
  kind: "password",
  username: "admin",
  group: "Битрикс24",
  source: "Выдал администратор",
  value: "portal-pass",
});
const webhook = mockSecret({ name: "Вебхук", kind: "token", group: "Битрикс24", value: "hook" });
const wifi = mockSecret({ name: "Wi-Fi", kind: "note", value: "wifi-pass" });

function openList() {
  resetSecrets([portal, webhook, wifi]);
  return renderApp("/credentials");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("группы записей", () => {
  it("раскладывает список по группам, записи без группы в конце", async () => {
    openList();

    const bitrix = await screen.findByRole("list", { name: "Битрикс24" });
    expect(
      within(bitrix)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([expect.stringContaining("Вебхук"), expect.stringContaining("Портал")]);
    expect(
      within(screen.getByRole("list", { name: NO_GROUP })).getByRole("link", { name: /Wi-Fi/ }),
    ).toBeInTheDocument();
  });

  it("сворачивает группу, запоминает это и раскрывает найденное при поиске", async () => {
    const { user } = openList();

    const toggle = await screen.findByRole("button", { name: "Битрикс24 (2)" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await user.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("list", { name: "Битрикс24" })).not.toBeInTheDocument();
    expect(screen.getByRole("list", { name: NO_GROUP })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(COLLAPSED_GROUPS_KEY) ?? "")).toEqual(["Битрикс24"]);

    await user.type(screen.getByPlaceholderText(/Поиск/), "Портал");
    expect(await screen.findByRole("list", { name: "Битрикс24" })).toBeInTheDocument();
    await user.clear(screen.getByPlaceholderText(/Поиск/));
    await waitFor(() =>
      expect(screen.queryByRole("list", { name: "Битрикс24" })).not.toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Битрикс24 (2)" }));
    expect(screen.getByRole("list", { name: "Битрикс24" })).toBeInTheDocument();
    expect(localStorage.getItem(COLLAPSED_GROUPS_KEY)).toBe("[]");
  });

  it("берёт свёрнутые группы из прошлого визита и не падает на испорченном значении", async () => {
    localStorage.setItem(COLLAPSED_GROUPS_KEY, JSON.stringify(["Битрикс24", 7]));
    openList();
    expect(await screen.findByRole("button", { name: "Битрикс24 (2)" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByRole("list", { name: "Битрикс24" })).not.toBeInTheDocument();
  });

  it("открывает все группы, если сохранённое значение не читается", async () => {
    localStorage.setItem(COLLAPSED_GROUPS_KEY, "{broken");
    openList();
    expect(await screen.findByRole("list", { name: "Битрикс24" })).toBeInTheDocument();
  });

  it("показывает группы в фильтре в том же порядке, что и в ленте", async () => {
    resetSecrets([
      mockSecret({ name: "Ключ", kind: "token", group: "Bitrix", value: "b" }),
      mockSecret({ name: "Почта", kind: "password", group: "Яндекс", value: "y" }),
      mockSecret({ name: "Сервер", kind: "password", group: "Админка", value: "a" }),
    ]);
    // PostgreSQL сортирует группы по-своему: латиница раньше кириллицы
    server.use(
      http.get("/api/credentials/groups", () =>
        HttpResponse.json([
          { name: "Bitrix", count: 1 },
          { name: "Админка", count: 1 },
          { name: "Яндекс", count: 1 },
        ]),
      ),
    );
    renderApp("/credentials");

    const select = await screen.findByRole("combobox", { name: "Группа" });
    await within(select).findByRole("option", { name: "Bitrix (1)" });
    const options = within(select)
      .getAllByRole("option")
      .slice(1)
      .map((option) => option.getAttribute("value"));
    await screen.findByRole("list", { name: "Bitrix" });
    const feed = screen
      .getAllByRole("list")
      .map((list) => list.getAttribute("aria-label"))
      .filter((name) => options.includes(name));
    expect(options).toEqual(["Админка", "Яндекс", "Bitrix"]);
    expect(feed).toEqual(options);
  });

  it("отбирает записи одной группы", async () => {
    const { user } = openList();

    const select = await screen.findByRole("combobox", { name: "Группа" });
    await screen.findByRole("option", { name: "Битрикс24 (2)" });
    await user.selectOptions(select, "Битрикс24");

    await waitFor(() =>
      expect(screen.queryByRole("link", { name: /Wi-Fi/ })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("list", { name: "Записи" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Портал|Вебхук/ })).toHaveLength(2);
  });

  it("показывает группу и источник в карточке", async () => {
    resetSecrets([portal]);
    renderApp(`/credentials/${portal.id_}`);

    expect(await screen.findByText("Логин и пароль · Битрикс24")).toBeInTheDocument();
    expect(screen.getByText("Выдал администратор")).toBeInTheDocument();
  });

  it("сохраняет группу и источник новой записи", async () => {
    const { user } = openList();

    await user.click(await screen.findByRole("button", { name: "Новая запись" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Название"), "Склад");
    await user.type(within(dialog).getByLabelText("Группа"), "Битрикс24");
    await user.type(within(dialog).getByLabelText("Откуда"), "Письмо от поддержки");
    await user.type(within(dialog).getByLabelText("Пароль"), "sklad-pass");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByText("Логин и пароль · Битрикс24")).toBeInTheDocument();
    // Источник виден и в карточке, и подписью строки списка, где нет логина
    expect(screen.getAllByText("Письмо от поддержки")).toHaveLength(2);
  });

  it("сортирует группы по алфавиту без мутации входа", () => {
    const secrets = [
      { group: "Я" },
      { group: null },
      { group: "А" },
      { group: "Я" },
    ] as unknown as Secret[];

    expect(groupSecrets(secrets).map(({ title, secrets }) => [title, secrets.length])).toEqual([
      ["А", 1],
      ["Я", 2],
      [NO_GROUP, 1],
    ]);
  });
});

describe("быстрое копирование", () => {
  it("копирует значение из списка, не открывая запись", async () => {
    const { user, router } = openList();

    await user.click(await screen.findByRole("button", { name: "Копировать значение: Портал" }));

    expect(await screen.findByText("Значение скопировано")).toBeInTheDocument();
    await expect(navigator.clipboard.readText()).resolves.toBe("portal-pass");
    expect(router.state.location.pathname).toBe("/credentials");
  });

  it("копирует логин из списка", async () => {
    const { user } = openList();

    await user.click(await screen.findByRole("button", { name: "Копировать логин: Портал" }));

    expect(await screen.findByText("Логин скопирован")).toBeInTheDocument();
    await expect(navigator.clipboard.readText()).resolves.toBe("admin");
    expect(screen.queryByRole("button", { name: "Копировать логин: Wi-Fi" })).toBeNull();
  });

  it("сообщает, если браузер запретил буфер обмена", async () => {
    const { user } = openList();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));

    await user.click(await screen.findByRole("button", { name: "Копировать логин: Портал" }));

    expect(await screen.findByText(/браузер запретил доступ/)).toBeInTheDocument();
  });
});

describe("экспорт и импорт", () => {
  it("выгружает зашифрованный файл и загружает его обратно с паролем", async () => {
    const { user } = openList();
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:export");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const passphrase = "пароль-выгрузки-1";

    await user.click(await screen.findByRole("button", { name: "Экспорт в файл" }));
    const exportForm = await screen.findByRole("dialog", { name: "Выгрузить все записи" });
    const save = within(exportForm).getByRole("button", { name: "Выгрузить" });
    await user.type(within(exportForm).getByLabelText("Пароль файла"), "короткий");
    expect(save).toBeDisabled();
    await user.clear(within(exportForm).getByLabelText("Пароль файла"));
    await user.type(within(exportForm).getByLabelText("Пароль файла"), passphrase);
    await user.type(within(exportForm).getByLabelText("Пароль ещё раз"), passphrase);
    await user.click(save);

    expect(await screen.findByText("Записи выгружены в зашифрованный файл")).toBeInTheDocument();
    const blob = createUrl.mock.calls[0]?.[0] as Blob;
    const text = await blob.text();
    expect(text).not.toContain("portal-pass");
    expect(JSON.parse(text)).toMatchObject({ format: "octopus.credentials.encrypted" });

    await user.upload(
      screen.getByLabelText("Файл импорта"),
      new File([text], "credentials.encrypted.json", { type: "application/json" }),
    );
    const unlock = await screen.findByRole("dialog", { name: "Импорт зашифрованного файла" });
    await user.type(within(unlock).getByLabelText("Пароль файла"), "чужой-пароль-12");
    await user.click(within(unlock).getByRole("button", { name: "Импортировать" }));
    expect(await screen.findByText("Пароль не подходит к файлу экспорта")).toBeInTheDocument();
    await user.clear(within(unlock).getByLabelText("Пароль файла"));
    await user.type(within(unlock).getByLabelText("Пароль файла"), passphrase);
    await user.click(within(unlock).getByRole("button", { name: "Импортировать" }));
    expect(await screen.findByText("Импорт завершён: создано 0, обновлено 3")).toBeInTheDocument();
  });

  it("выгружает открытый JSON только по отдельной кнопке", async () => {
    const { user } = openList();
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:export");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    await user.click(await screen.findByRole("button", { name: "Экспорт в файл" }));
    await user.click(await screen.findByRole("button", { name: "Без шифрования" }));

    expect(await screen.findByText("Выгружено записей: 3")).toBeInTheDocument();
    expect(click).toHaveBeenCalledOnce();
    const blob = createUrl.mock.calls[0]?.[0] as Blob;
    const file = JSON.parse(await blob.text()) as { items: { name: string; value: string }[] };
    expect(file.items).toContainEqual(
      expect.objectContaining({ name: "Портал", value: "portal-pass" }),
    );
  });

  it("загружает записи из файла и обновляет список", async () => {
    const { user } = openList();
    const file = {
      format: "octopus.credentials",
      version: 1,
      items: [
        {
          name: "Почта",
          kind: "password",
          group: "Дом",
          source: null,
          key: null,
          username: "me",
          url: null,
          notes: null,
          allowed_services: [],
          value: "mail-pass",
        },
      ],
    };

    await screen.findByRole("link", { name: /Портал/ });
    await user.upload(
      screen.getByLabelText("Файл импорта"),
      new File([JSON.stringify(file)], "credentials.json", { type: "application/json" }),
    );

    expect(await screen.findByText("Импорт завершён: создано 1, обновлено 0")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /Почта/ })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Дом" })).toBeInTheDocument();
  });

  it("не отправляет файл чужого формата", async () => {
    const { user } = openList();

    await screen.findByRole("link", { name: /Портал/ });
    await user.upload(
      screen.getByLabelText("Файл импорта"),
      new File(["not json"], "broken.json", { type: "application/json" }),
    );

    expect(await screen.findByText("Файл не похож на JSON")).toBeInTheDocument();
  });
});
