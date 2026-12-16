import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockSecret, resetSecrets } from "@/mocks/credentials";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

const main = () => within(screen.getByRole("main"));

/** Кнопка копирования в строке «Логин» карточки */
function copyLoginButton(): HTMLElement {
  const row = main().getByText("Логин").parentElement;
  if (!row) throw new Error("Нет строки «Логин»");
  return within(row).getByRole("button", { name: "Копировать: Логин" });
}

const secret = mockSecret({
  name: "GitHub",
  kind: "password",
  username: "demo",
  url: "https://github.com",
  key: "github.token",
  notes: "Рабочий аккаунт",
  allowed_services: ["publications"],
  value: "gh-secret",
});

function openSecret() {
  resetSecrets([secret]);
  return renderApp(`/credentials/${secret.id_}`);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("карточка записи", () => {
  it("показывает все открытые поля и копирует логин", async () => {
    const { user } = openSecret();

    await screen.findByRole("heading", { name: "GitHub" });
    expect(screen.getByRole("link", { name: "https://github.com" })).toHaveAttribute(
      "target",
      "_blank",
    );
    expect(screen.getByText("github.token")).toBeInTheDocument();
    expect(main().getByText("publications")).toBeInTheDocument();
    expect(screen.getByText("Рабочий аккаунт")).toBeInTheDocument();

    await user.click(copyLoginButton());

    expect(await screen.findByText("Логин: скопировано")).toBeInTheDocument();
    await expect(navigator.clipboard.readText()).resolves.toBe("demo");
  });

  it("пишет «Только ты», если запись не открыта сервисам", async () => {
    resetSecrets([{ ...secret, allowed_services: [] }]);
    renderApp(`/credentials/${secret.id_}`);

    expect(await screen.findByText("Только ты")).toBeInTheDocument();
  });

  it("показывает причину, если запись не открылась", async () => {
    server.use(
      http.get("/api/credentials/:id", () =>
        HttpResponse.json({ detail: "Сервис недоступен" }, { status: 502 }),
      ),
    );
    openSecret();

    expect(
      await screen.findByText(
        "Не удалось открыть запись: Сервис недоступен",
        {},
        { timeout: 4000 },
      ),
    ).toBeInTheDocument();
  });
});

describe("ошибки действий с записью", () => {
  it("сообщает, если браузер не дал записать в буфер обмена", async () => {
    const { user } = openSecret();
    await screen.findByRole("heading", { name: "GitHub" });
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));

    await user.click(screen.getByRole("button", { name: "Копировать значение" }));

    expect(
      await screen.findByText("Не удалось скопировать: браузер запретил доступ к буферу обмена"),
    ).toBeInTheDocument();
  });

  it("сообщает об ошибке копирования открытого поля", async () => {
    const { user } = openSecret();
    await screen.findByRole("heading", { name: "GitHub" });
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));

    await user.click(copyLoginButton());

    expect((await screen.findAllByText(/браузер запретил доступ/))[0]).toBeInTheDocument();
  });

  it("сообщает, если значение не удалось показать", async () => {
    server.use(
      http.post("/api/credentials/:id/reveal", () =>
        HttpResponse.json({ detail: "Ключ шифрования не найден" }, { status: 500 }),
      ),
    );
    const { user } = openSecret();

    await user.click(await screen.findByRole("button", { name: "Показать" }));

    expect(await screen.findByText("Ключ шифрования не найден")).toBeInTheDocument();
    expect(screen.getByText("••••••••••••")).toBeInTheDocument();
  });

  it("остаётся на записи, если удаление не прошло", async () => {
    server.use(
      http.post("/api/credentials/bulk-delete", () =>
        HttpResponse.json({ detail: "База только для чтения" }, { status: 503 }),
      ),
    );
    const { user, router } = openSecret();

    await user.click(await screen.findByRole("button", { name: "Удалить" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );

    expect(await screen.findByText("База только для чтения")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/credentials/${secret.id_}`);
  });

  it("не закрывает форму, если сервис отклонил создание", async () => {
    server.use(
      http.post("/api/credentials", () =>
        HttpResponse.json({ detail: [{ msg: "Такой ключ уже есть" }] }, { status: 422 }),
      ),
    );
    const { user } = openSecret();

    await user.click(await screen.findByRole("button", { name: "Новая запись" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Название"), "Дубль");
    await user.type(within(dialog).getByLabelText("Пароль"), "x");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByText("Такой ключ уже есть")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("не закрывает форму, если правка не сохранилась", async () => {
    server.use(
      http.patch("/api/credentials/:id", () =>
        HttpResponse.json({ detail: "Запись не найдена" }, { status: 404 }),
      ),
    );
    const { user } = openSecret();

    await user.click(await screen.findByRole("button", { name: "Изменить" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByText("Запись не найдена")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("форма записи", () => {
  it("сохраняет вид, ключ и доступ сервисам и показывает их в карточке", async () => {
    resetSecrets([]);
    const { user } = renderApp("/credentials");

    await user.click(await screen.findByRole("button", { name: "Новая запись" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Название"), "Unsplash");
    await user.selectOptions(within(dialog).getByLabelText("Вид"), "API-ключ");
    await user.type(within(dialog).getByLabelText("Ключ"), "sk-test");
    await user.type(within(dialog).getByLabelText("Заметки"), "для публикаций");
    expect(within(dialog).queryByLabelText("Машинный ключ")).not.toBeInTheDocument();
    const services = within(dialog).getByRole("group", { name: "Доступ сервисам" });
    await user.click(within(services).getByRole("button", { name: "publications" }));
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    const key = within(dialog).getByLabelText("Машинный ключ");
    expect(key).toBeRequired();
    expect(key).toHaveAttribute("aria-invalid", "true");
    expect(key).toHaveAccessibleDescription(/По нему сервис получает значение/);
    await user.type(key, "unsplash.access_key");
    await user.click(within(services).getByRole("button", { name: "diary" }));
    await user.click(within(services).getByRole("button", { name: "diary" }));
    expect(within(services).getByRole("button", { name: "diary" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    await screen.findByRole("heading", { name: "Unsplash" });
    expect(screen.getByText("API-ключ", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("unsplash.access_key")).toBeInTheDocument();
    expect(main().getByText("publications")).toBeInTheDocument();
    expect(main().queryByText("diary")).not.toBeInTheDocument();
    expect(screen.getByText("для публикаций")).toBeInTheDocument();
  });

  it("не принимает машинный ключ с заглавными буквами и пробелами", async () => {
    const { user } = openSecret();

    await user.click(await screen.findByRole("button", { name: "Изменить" }));
    const dialog = await screen.findByRole("dialog");
    const key = within(dialog).getByLabelText("Машинный ключ");
    await user.clear(key);
    await user.type(key, "My Key");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    expect(key).toHaveAccessibleDescription(/Латиница в нижнем регистре/);
  });

  it("генерирует пароль из 24 символов, каждый раз новый", async () => {
    const { user } = openSecret();

    await user.click(await screen.findByRole("button", { name: "Новая запись" }));
    const dialog = await screen.findByRole("dialog");
    const value = within(dialog).getByLabelText("Пароль");
    const generate = within(dialog).getByRole("button", { name: "Сгенерировать пароль" });
    await user.click(generate);
    const first = (value as HTMLTextAreaElement).value;
    await user.click(generate);

    expect(first).toHaveLength(24);
    expect((value as HTMLTextAreaElement).value).not.toBe(first);
  });

  it("закрывается крестиком без сохранения", async () => {
    const { user } = openSecret();

    await user.click(await screen.findByRole("button", { name: "Новая запись" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Закрыть" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
