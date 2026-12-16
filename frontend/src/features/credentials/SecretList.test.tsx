import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { mockSecret, resetSecrets } from "@/mocks/credentials";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

const SECRETS = [
  mockSecret({ name: "GitHub", kind: "password", username: "demo", value: "1" }),
  mockSecret({ name: "Unsplash", kind: "api_key", value: "2" }),
  mockSecret({ name: "Mapbox", kind: "api_key", value: "3" }),
  mockSecret({ name: "Wi-Fi", kind: "note", value: "4" }),
];

async function listedNames(): Promise<string[]> {
  const list = await screen.findByRole("list", { name: "Записи" });
  return within(list)
    .getAllByRole("link")
    .map((link) => link.textContent ?? "");
}

describe("список учётных данных", () => {
  it("ищет по названию после паузы во вводе", async () => {
    resetSecrets(SECRETS);
    const { user } = renderApp("/credentials");
    await screen.findByRole("link", { name: /Unsplash/ });

    await user.type(screen.getByPlaceholderText(/Поиск по названию/), "git");

    await waitFor(async () => expect(await listedNames()).toEqual(["GitHubdemo"]));
  });

  it("сообщает, что ничего не найдено", async () => {
    resetSecrets(SECRETS);
    const { user } = renderApp("/credentials");
    await screen.findByRole("link", { name: /Unsplash/ });

    await user.type(screen.getByPlaceholderText(/Поиск по названию/), "нет такого");

    expect(await screen.findByText("Ничего не найдено")).toBeInTheDocument();
  });

  it("отбирает записи по виду и снимает фильтр кнопкой «Все»", async () => {
    resetSecrets(SECRETS);
    const { user } = renderApp("/credentials");
    await screen.findByRole("link", { name: /Wi-Fi/ });

    await user.click(screen.getByRole("button", { name: "API-ключ" }));
    await waitFor(() => expect(screen.queryByRole("link", { name: /Wi-Fi/ })).toBeNull());
    expect(screen.getByRole("button", { name: "API-ключ" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(await listedNames()).toEqual(["MapboxAPI-ключ", "UnsplashAPI-ключ"]);

    await user.click(screen.getByRole("button", { name: "Все" }));
    expect(await screen.findByRole("link", { name: /Wi-Fi/ })).toBeInTheDocument();
  });

  it("подгружает следующую страницу по курсору", async () => {
    const [first, second] = SECRETS;
    server.use(
      http.get("/api/credentials", ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        const page = cursor
          ? { items: [{ ...second, value: undefined }], next_cursor: null }
          : { items: [{ ...first, value: undefined }], next_cursor: "page-2" };
        return HttpResponse.json(page);
      }),
    );
    const { user } = renderApp("/credentials");

    await user.click(await screen.findByRole("button", { name: "Показать ещё" }));

    expect(await screen.findByRole("link", { name: /Unsplash/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /GitHub/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Показать ещё" })).not.toBeInTheDocument();
  });

  it("показывает причину, если список не загрузился", async () => {
    server.use(
      http.get("/api/credentials", () =>
        HttpResponse.json({ detail: "Нет доступа к базе" }, { status: 503 }),
      ),
    );
    renderApp("/credentials");

    expect(
      await screen.findByText("Не удалось загрузить: Нет доступа к базе", {}, { timeout: 4000 }),
    ).toBeInTheDocument();
  });
});
