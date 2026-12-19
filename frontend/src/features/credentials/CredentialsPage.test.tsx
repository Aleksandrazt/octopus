import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { mockSecret, resetSecrets } from "@/mocks/credentials";
import { renderApp } from "@/test/renderApp";

const secret = mockSecret({
  name: "GitHub",
  kind: "password",
  username: "demo",
  url: "https://github.com",
  value: "gh-secret-value",
});
const other = mockSecret({ name: "Unsplash", kind: "api_key", value: "sk-value" });

function openSecret() {
  resetSecrets([secret, other]);
  return renderApp(`/credentials/${secret.id_}`);
}

describe("раздел учётных данных", () => {
  it("показывает список и скрытое значение открытой записи", async () => {
    openSecret();

    expect(await screen.findByRole("heading", { name: "GitHub" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Unsplash/ })).toBeInTheDocument();
    expect(screen.getByText("••••••••••••")).toBeInTheDocument();
    expect(screen.queryByText("gh-secret-value")).not.toBeInTheDocument();
  });

  it("показывает и снова скрывает значение", async () => {
    const { user } = openSecret();

    await user.click(await screen.findByRole("button", { name: "Показать" }));
    expect(await screen.findByText("gh-secret-value")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Скрыть" }));
    expect(screen.queryByText("gh-secret-value")).not.toBeInTheDocument();
  });

  it("копирует значение, не показывая его", async () => {
    const { user } = openSecret();

    await user.click(await screen.findByRole("button", { name: "Копировать значение" }));

    expect(await screen.findByText("Значение скопировано")).toBeInTheDocument();
    await expect(navigator.clipboard.readText()).resolves.toBe("gh-secret-value");
    expect(screen.queryByText("gh-secret-value")).not.toBeInTheDocument();
  });

  it("сохраняет правку без нового значения", async () => {
    const { user } = openSecret();

    await user.click(await screen.findByRole("button", { name: "Изменить" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("Название");
    await user.clear(name);
    await user.type(name, "GitHub рабочий");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByText("Изменения сохранены")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "GitHub рабочий" })).toBeInTheDocument();
  });

  it("не принимает адрес с протоколом, кроме http и https", async () => {
    const { user } = openSecret();

    await user.click(await screen.findByRole("button", { name: "Изменить" }));
    const dialog = await screen.findByRole("dialog");
    const url = within(dialog).getByLabelText("Адрес сайта");
    await user.clear(url);
    await user.type(url, "javascript:alert(1)");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    expect(
      await within(dialog).findByText("Адрес должен начинаться с http:// или https://"),
    ).toBeInTheDocument();
  });

  it("называет поля формы коротко, а подсказку и ошибку связывает как описание", async () => {
    const { user } = openSecret();

    await user.click(await screen.findByRole("button", { name: "Новая запись" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    const value = await within(dialog).findByRole("textbox", { name: "Пароль" });
    expect(value.tagName).toBe("TEXTAREA");
    expect(value).toHaveAccessibleDescription("Обязательное поле");
    expect(within(dialog).getByRole("textbox", { name: "Название" })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(value).toHaveAttribute("aria-invalid", "true");
    expect(within(dialog).getByRole("textbox", { name: "Название" })).toBeRequired();
    expect(within(dialog).getByRole("textbox", { name: "Адрес сайта" })).not.toBeRequired();
    expect(within(dialog).queryByRole("textbox", { name: "Машинный ключ" })).toBeNull();
    const services = within(dialog).getByRole("group", { name: "Доступ сервисам" });
    await user.click(within(services).getByRole("button", { name: "publications" }));
    expect(
      within(dialog).getByRole("textbox", { name: "Машинный ключ" }),
    ).toHaveAccessibleDescription(/По нему сервис получает значение/);
  });

  it("удаляет запись и возвращает к списку без ошибки загрузки", async () => {
    const { user, router } = openSecret();

    await user.click(await screen.findByRole("button", { name: "Удалить" }));
    await user.click(await screen.findByRole("button", { name: "Удалить" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/credentials"));
    expect(await screen.findByText("Запись удалена")).toBeInTheDocument();
    expect(screen.queryByText(/Не удалось открыть запись/)).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: /GitHub/ })).not.toBeInTheDocument(),
    );
  });

  it("создаёт запись и открывает её", async () => {
    const { user, router } = openSecret();

    await user.click(await screen.findByRole("button", { name: "Новая запись" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Название"), "Sentry");
    await user.type(within(dialog).getByLabelText("Пароль"), "sentry-token");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByRole("heading", { name: "Sentry" })).toBeInTheDocument();
    expect(router.state.location.pathname).not.toBe(`/credentials/${secret.id_}`);
  });
});
