import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  careMedicines,
  careRecipes,
  careWeek,
  DEMO_RECIPE_ID,
  mockRecipe,
  resetCare,
} from "@/mocks/care";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

describe("здоровье и уход: правка и удаление", () => {
  it("добавляет, меняет и удаляет средство ухода", async () => {
    const { user } = renderApp("/care/skin");

    const list = await screen.findByRole("list", { name: "Средства" });
    expect(within(list).getByText("очищение")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Средство" }));
    let dialog = await screen.findByRole("dialog", { name: "Новое средство" });
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    await waitFor(() =>
      expect(within(dialog).getByLabelText(/Название/)).toHaveAttribute("aria-invalid", "true"),
    );
    await user.type(within(dialog).getByLabelText(/Название/), "Graceface");
    await user.type(within(dialog).getByLabelText("Для чего"), "пилинг");
    await user.type(within(dialog).getByLabelText("Заметки"), "раз в неделю");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    const added = await within(list).findByRole("listitem", { name: "Graceface" });
    expect(within(added).getByText("раз в неделю")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Изменить «Bioderma»" }));
    dialog = await screen.findByRole("dialog", { name: "Средство" });
    expect(within(dialog).getByLabelText(/Название/)).toHaveValue("Bioderma");
    await user.click(within(dialog).getByLabelText("Сейчас пользуюсь"));
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const bioderma = within(list).getByRole("listitem", { name: "Bioderma" });
    expect(await within(bioderma).findByText("не использую")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Удалить «Nivea SPF 30»" }));
    await user.click(await screen.findByRole("button", { name: "Удалить" }));
    await waitFor(() =>
      expect(within(list).queryByRole("listitem", { name: "Nivea SPF 30" })).toBeNull(),
    );

    await user.click(screen.getByRole("button", { name: "Средство" }));
    dialog = await screen.findByRole("dialog", { name: "Новое средство" });
    await user.click(within(dialog).getByRole("button", { name: "Отмена" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("показывает пустые средства и ошибку загрузки расписания", async () => {
    resetCare({ products: [] });
    server.use(
      http.get("/api/care/skin/schedule", () =>
        HttpResponse.json({ detail: "Care недоступен" }, { status: 503 }),
      ),
    );
    renderApp("/care/skin");

    expect(await screen.findByText("Средств пока нет.")).toBeVisible();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не удалось загрузить расписание: Care недоступен",
    );
  });

  it("переставляет шаги ухода и закрывает окно без сохранения", async () => {
    const { user } = renderApp("/care/skin");

    await user.click(await screen.findByRole("button", { name: "Изменить уход: Пн, утро" }));
    let dialog = await screen.findByRole("dialog", { name: "Уход: Пн, утро" });
    await user.click(within(dialog).getByRole("button", { name: "Опустить шаг 1" }));
    await user.click(within(dialog).getByRole("button", { name: "Поднять шаг 4" }));
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const monday = careWeek().find((slot) => slot.weekday === 1 && slot.period === "morning");
    expect(monday?.steps.map(({ title }) => title)).toEqual([
      "тоник",
      "Bioderma",
      "Nivea SPF 30",
      "дневной Synergetic",
    ]);

    await user.click(screen.getByRole("button", { name: "Изменить уход: Пн, вечер" }));
    dialog = await screen.findByRole("dialog", { name: "Уход: Пн, вечер" });
    await user.click(within(dialog).getByRole("button", { name: "Удалить шаг 1" }));
    await user.click(within(dialog).getByRole("button", { name: "Отмена" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const evening = careWeek().find((slot) => slot.weekday === 1 && slot.period === "evening");
    expect(evening?.steps).toHaveLength(3);

    await user.click(screen.getByRole("button", { name: "Изменить уход: Вс, вечер" }));
    dialog = await screen.findByRole("dialog", { name: "Уход: Вс, вечер" });
    for (const _ of [1, 2, 3]) {
      await user.click(within(dialog).getByRole("button", { name: "Удалить шаг 1" }));
    }
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("шагов нет")).toBeVisible();
  });

  it("подсказывает в шагах ухода средства из библиотеки", async () => {
    const { user } = renderApp("/care/skin");

    await user.click(await screen.findByRole("button", { name: "Изменить уход: Вс, вечер" }));
    const dialog = await screen.findByRole("dialog", { name: "Уход: Вс, вечер" });
    await user.click(within(dialog).getByRole("button", { name: "Добавить шаг" }));
    const step = within(dialog).getByRole("combobox", { name: "Шаг 4" });
    const suggestions = document.getElementById(step.getAttribute("list") ?? "");
    await waitFor(() =>
      expect(
        [...(suggestions?.querySelectorAll("option") ?? [])].map(({ value }) => value),
      ).toEqual(["Bioderma", "Nivea SPF 30"]),
    );

    await user.type(step, "Nivea SPF 30");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const sunday = careWeek().find((slot) => slot.weekday === 7 && slot.period === "evening");
    expect(sunday?.steps.at(-1)?.title).toBe("Nivea SPF 30");
  });

  it("меняет курс лекарства, проверяет даты и удаляет его", async () => {
    const { user } = renderApp("/care/medicines");

    await user.click(await screen.findByRole("button", { name: "Изменить «Омега-3»" }));
    const dialog = await screen.findByRole("dialog", { name: "Омега-3" });
    await user.click(within(dialog).getByRole("button", { name: "Убрать приём 2" }));
    await user.click(within(dialog).getByRole("button", { name: "Ещё приём" }));
    await user.type(within(dialog).getByLabelText("Начало курса"), "2026-12-20");
    await user.type(within(dialog).getByLabelText("Конец курса"), "2026-12-10");
    await user.type(within(dialog).getByLabelText("Заметки"), "после еды");
    await user.click(within(dialog).getByLabelText("Принимаю сейчас"));
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    expect(
      await within(dialog).findByText("Курс не может закончиться раньше, чем начался"),
    ).toBeVisible();

    await user.clear(within(dialog).getByLabelText("Конец курса"));
    await user.type(within(dialog).getByLabelText("Конец курса"), "2027-01-20");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    const card = await screen.findByRole("listitem", { name: "Омега-3" });
    expect(await within(card).findByText("не принимаю")).toBeVisible();
    expect(within(card).getByText(/Курс с/)).toBeVisible();
    expect(careMedicines().find((item) => item.title === "Омега-3")).toMatchObject({
      times: ["09:00", "21:00"],
      starts_on: "2026-12-20",
      ends_on: "2027-01-20",
      notes: "после еды",
      active: false,
    });

    await user.click(screen.getByRole("button", { name: "Удалить «Витамин D»" }));
    await user.click(await screen.findByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "Витамин D" })).toBeNull());
  });

  it("предлагает добавить первое лекарство и показывает ошибку дня", async () => {
    resetCare({ medicines: [] });
    server.use(
      http.get("/api/care/days/:day", () =>
        HttpResponse.json({ detail: "Care недоступен" }, { status: 503 }),
      ),
    );
    const { user } = renderApp("/care/medicines");

    expect(await screen.findByText(/Добавь витамины, добавки и лекарства/)).toBeVisible();
    await user.click(screen.getByRole("link", { name: "Сегодня" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не удалось загрузить день: Care недоступен",
    );
  });

  it("без приёмов на день предлагает добавить лекарство", async () => {
    resetCare({ medicines: [] });
    const { user } = renderApp("/care?day=2026-12-18");

    expect(await screen.findByText("На этот день приёмов нет.")).toBeVisible();
    expect(screen.queryByText(/Выпито/)).toBeNull();
    await user.click(screen.getByRole("link", { name: "Добавить лекарство или витамин" }));
    expect(await screen.findByText(/Добавь витамины, добавки и лекарства/)).toBeVisible();
  });

  it("листает дни ухода назад и возвращается к сегодня", async () => {
    const { user } = renderApp("/care?day=2026-12-18");

    await screen.findByText("ретинол KatieMur");
    await user.click(screen.getByRole("button", { name: "Предыдущий день" }));
    expect(await screen.findByText("Graceface")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Сегодня" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Сегодня" })).toBeNull());
  });

  it("правит рецепт, убирает продукт и шаг и удаляет рецепт", async () => {
    const { user, router } = renderApp(`/care/recipes/${DEMO_RECIPE_ID}`);

    const recipe = await screen.findByRole("article", { name: "Сырники" });
    await user.click(within(recipe).getByRole("button", { name: "Изменить рецепт" }));
    const dialog = await screen.findByRole("dialog", { name: "Сырники" });
    await user.clear(within(dialog).getByLabelText("Порций"));
    await user.type(within(dialog).getByLabelText("Порций"), "3");
    await user.type(within(dialog).getByLabelText("Описание"), "На завтрак");
    await user.click(within(dialog).getByRole("button", { name: "Убрать продукт 3" }));
    await user.click(within(dialog).getByRole("button", { name: "Продукт" }));
    await user.type(within(dialog).getByLabelText("Продукт 3"), "Сахар");
    await user.click(within(dialog).getByRole("button", { name: "Убрать шаг 2" }));
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await within(recipe).findByText("порций: 3")).toBeVisible();
    expect(within(recipe).getByText("На завтрак")).toBeVisible();
    expect(careRecipes().find((item) => item.id_ === DEMO_RECIPE_ID)).toMatchObject({
      servings: 3,
      ingredients: [
        { name: "Творог 5%", amount: "400 г" },
        { name: "Яйцо", amount: "1 шт." },
        { name: "Сахар", amount: "" },
      ],
      steps: ["Смешать творог с яйцом и мукой", "Обжарить по 3 минуты"],
    });

    await user.click(within(recipe).getByRole("button", { name: "Удалить рецепт" }));
    await user.click(await screen.findByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/care/recipes"));
    expect(await screen.findByText(/Здесь будут рецепты/)).toBeVisible();
    expect(careRecipes()).toEqual([]);
  });

  it("показывает рецепт без продуктов и шагов и пустой поиск", async () => {
    resetCare({
      recipes: [mockRecipe({ id_: DEMO_RECIPE_ID, title: "Сырники", description: "Быстро" })],
    });
    const { user } = renderApp(`/care/recipes/${DEMO_RECIPE_ID}`);

    const recipe = await screen.findByRole("article", { name: "Сырники" });
    expect(within(recipe).getByText("Продукты не указаны.")).toBeVisible();
    expect(within(recipe).getByText("Шаги не записаны.")).toBeVisible();
    await user.click(within(recipe).getByRole("button", { name: "В план дня" }));
    expect(await within(recipe).findByRole("link", { name: "Открыть план" })).toBeVisible();

    await user.click(screen.getByRole("link", { name: "Рецепты" }));
    const card = await screen.findByRole("link", { name: /Сырники/ });
    expect(card).toHaveTextContent("СырникиБыстро");
    await user.type(await screen.findByLabelText("Найти рецепт"), "борщ");
    expect(await screen.findByText("Ничего не нашлось.")).toBeVisible();
  });

  it("не предлагает «В план дня», когда план дня не отвечает", async () => {
    server.use(
      http.get("/api/check_all_services", () =>
        HttpResponse.json({ gateway: { status: "ok" }, care: { status: "ok" } }),
      ),
    );
    renderApp(`/care/recipes/${DEMO_RECIPE_ID}`);

    const recipe = await screen.findByRole("article", { name: "Сырники" });
    await waitFor(() =>
      expect(within(recipe).queryByRole("button", { name: "В план дня" })).toBeNull(),
    );
  });
});
