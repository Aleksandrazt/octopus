import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { careMedicines, careRecipes, careWeek, DEMO_RECIPE_ID } from "@/mocks/care";
import { plannerItems } from "@/mocks/planner";
import { renderApp } from "@/test/renderApp";

// 18 декабря 2026 года — пятница: вечером ретинол
const FRIDAY = "2026-12-18";

describe("здоровье и уход", () => {
  it("показывает уход дня и отмечает выпитое", async () => {
    const { user } = renderApp(`/care?day=${FRIDAY}`);

    expect(await screen.findByText("ретинол KatieMur")).toBeVisible();
    expect(screen.getByText("ретинол KatieMur").tagName).toBe("STRONG");
    expect(screen.getByText("Выпито 0 из 3")).toBeVisible();

    const doses = screen.getByRole("list", { name: "Приёмы" });
    const morning = within(doses).getByRole("checkbox", { name: "09:00 Витамин D" });
    await user.click(morning);
    await waitFor(() => expect(morning).toHaveAttribute("aria-checked", "true"));
    expect(screen.getByText("Выпито 1 из 3")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Следующий день" }));
    expect(await screen.findByText("Graceface")).toBeVisible();
    expect(screen.getByText("Выпито 0 из 3")).toBeVisible();
  });

  it("меняет уход в расписании недели", async () => {
    const { user } = renderApp("/care/skin");

    const table = await screen.findByRole("table", { name: "Расписание ухода" });
    const wednesday = await within(table).findByRole("row", { name: /^Ср/ });
    expect(within(wednesday).getByText("патчи Red Wine Please!, затем снять")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Изменить уход: Пт, вечер" }));
    const dialog = await screen.findByRole("dialog", { name: "Уход: Пт, вечер" });
    await user.click(within(dialog).getByRole("button", { name: "Удалить шаг 3" }));
    await user.click(within(dialog).getByRole("button", { name: "Добавить шаг" }));
    await user.type(within(dialog).getByRole("combobox", { name: "Шаг 5" }), "маска");
    await user.click(within(dialog).getByRole("button", { name: "Выделить шаг 5" }));
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const friday = careWeek().find((slot) => slot.weekday === 5 && slot.period === "evening");
    expect(friday?.steps.map(({ title, accent }) => [title, accent])).toEqual([
      ["Bioderma", false],
      ["тоник", false],
      ["ретинол KatieMur", true],
      ["ночной Synergetic", false],
      ["маска", true],
    ]);
    const row = within(table).getByRole("row", { name: /^Пт/ });
    expect(await within(row).findByText("маска")).toBeVisible();
  });

  it("добавляет витамин с временем приёма и днями недели", async () => {
    const { user } = renderApp("/care/medicines");

    await screen.findByRole("listitem", { name: "Омега-3" });
    await user.click(screen.getByRole("button", { name: "Добавить" }));
    const dialog = await screen.findByRole("dialog", { name: "Новое лекарство или витамин" });
    await user.type(within(dialog).getByLabelText(/Название/), "Магний");
    await user.type(within(dialog).getByLabelText("Дозировка"), "400 мг");
    await user.clear(within(dialog).getByLabelText("Приём 1"));
    await user.type(within(dialog).getByLabelText("Приём 1"), "21:30");
    const days = within(dialog).getByRole("group", { name: "Дни недели" });
    await user.click(within(days).getByRole("button", { name: "Пн" }));
    await user.click(within(days).getByRole("button", { name: "Чт" }));
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    const card = await screen.findByRole("listitem", { name: "Магний" });
    expect(within(card).getByText("пн, чт", { exact: false })).toBeVisible();
    expect(careMedicines().find((item) => item.title === "Магний")).toMatchObject({
      dose: "400 мг",
      times: ["21:30:00"],
      weekdays: [1, 4],
    });
  });

  it("создаёт рецепт и ставит его в план дня", async () => {
    const { user, router } = renderApp("/care/recipes");

    await screen.findByRole("link", { name: /Сырники/ });
    await user.click(screen.getAllByRole("button", { name: "Новый рецепт" })[0] as HTMLElement);
    const dialog = await screen.findByRole("dialog", { name: "Новый рецепт" });
    await user.type(within(dialog).getByLabelText(/Название/), "Овсянка");
    await user.type(within(dialog).getByLabelText("Готовить, минут"), "10");
    await user.type(within(dialog).getByLabelText("Продукт 1"), "Овсяные хлопья");
    await user.type(within(dialog).getByLabelText("Количество 1"), "50 г");
    await user.type(within(dialog).getByLabelText("Шаг 1"), "Залить кипятком");
    await user.click(within(dialog).getByRole("button", { name: "Шаг" }));
    await user.type(within(dialog).getByLabelText("Шаг 2"), "Добавить ягоды");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    const recipe = await screen.findByRole("article", { name: "Овсянка" });
    const saved = careRecipes().find((item) => item.title === "Овсянка");
    expect(router.state.location.pathname).toBe(`/care/recipes/${saved?.id_}`);
    expect(saved).toMatchObject({
      cook_minutes: 10,
      ingredients: [{ name: "Овсяные хлопья", amount: "50 г" }],
      steps: ["Залить кипятком", "Добавить ягоды"],
    });
    expect(within(recipe).getByRole("list", { name: "Шаги" })).toHaveTextContent(
      "1Залить кипятком2Добавить ягоды",
    );

    await user.clear(within(recipe).getByLabelText("День плана"));
    await user.type(within(recipe).getByLabelText("День плана"), FRIDAY);
    await user.click(within(recipe).getByRole("button", { name: "В план дня" }));
    await waitFor(() =>
      expect(plannerItems().find((item) => item.source === "recipe")).toMatchObject({
        day: FRIDAY,
        title: "Приготовить «Овсянка»",
        source_ref: saved?.id_,
      }),
    );
  });

  it("ищет рецепт по продукту и открывает его", async () => {
    const { user } = renderApp("/care/recipes");

    await user.type(await screen.findByLabelText("Найти рецепт"), "творог");
    await user.click(await screen.findByRole("link", { name: /Сырники/ }));
    const recipe = await screen.findByRole("article", { name: "Сырники" });
    expect(within(recipe).getByRole("list", { name: "Продукты" })).toHaveTextContent(
      "Творог 5%400 г",
    );
    expect(careRecipes().map(({ id_ }) => id_)).toContain(DEMO_RECIPE_ID);
  });
});
