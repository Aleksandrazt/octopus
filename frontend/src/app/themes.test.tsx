import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { renderApp } from "@/test/renderApp";
import { NEW_YEAR_THEME_ID, OCTOPUS_THEME_ID, saveThemeChoice, tokenVariable } from "@/theme";

const NEW_YEAR_EVE = new Date(2026, 11, 31);
const SUMMER_DAY = new Date(2026, 6, 1);

const root = document.documentElement;

function decoration(name: string): Element | null {
  return document.querySelector(`[data-decoration="${name}"]`);
}

afterEach(() => {
  root.removeAttribute("style");
  delete root.dataset.theme;
});

describe("темы приложения", () => {
  it("в праздники без выбора включает новогоднюю тему с украшениями", async () => {
    renderApp("/", { now: NEW_YEAR_EVE });
    expect(await screen.findByRole("heading", { name: "С чего начнём?" })).toBeInTheDocument();

    expect(root.dataset.theme).toBe(NEW_YEAR_THEME_ID);
    expect(root.style.getPropertyValue(tokenVariable("accent"))).toBe("#f2b632");
    // Шапка на знаке в боковой панели и на главной, снег, гирлянда и шары на обложке
    expect(document.querySelectorAll('[data-decoration="santa-hat"]').length).toBeGreaterThan(0);
    expect(decoration("snowfall")).not.toBeNull();
    expect(decoration("garland")).not.toBeNull();
    expect(decoration("ornaments")).not.toBeNull();
  });

  it("вне сезона показывает базовую тему без украшений", async () => {
    renderApp("/", { now: SUMMER_DAY });
    expect(await screen.findByRole("heading", { name: "С чего начнём?" })).toBeInTheDocument();

    expect(root.dataset.theme).toBe(OCTOPUS_THEME_ID);
    expect(root.style.getPropertyValue(tokenVariable("accent"))).toBe("");
    expect(decoration("santa-hat")).toBeNull();
    expect(decoration("snowfall")).toBeNull();
  });

  it("выбранная тема важнее даты и переживает перезагрузку", async () => {
    const { user, unmount } = renderApp("/", { now: NEW_YEAR_EVE });
    const sidebar = (await screen.findAllByRole("complementary"))[0] as HTMLElement;
    await user.click(within(sidebar).getByRole("button", { name: "Сменить тему" }));
    // В меню только темы, отмечена показанная сейчас
    expect(await screen.findAllByRole("menuitemradio")).toHaveLength(2);
    expect(screen.getByRole("menuitemradio", { name: "Новогодняя" })).toBeChecked();

    await user.click(screen.getByRole("menuitemradio", { name: "Осьминог" }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(root.dataset.theme).toBe(OCTOPUS_THEME_ID);
    expect(decoration("snowfall")).toBeNull();
    unmount();

    renderApp("/", { now: NEW_YEAR_EVE });
    expect(await screen.findByRole("heading", { name: "С чего начнём?" })).toBeInTheDocument();
    expect(root.dataset.theme).toBe(OCTOPUS_THEME_ID);
  });

  it("летом можно включить новогоднюю тему вручную", async () => {
    saveThemeChoice(NEW_YEAR_THEME_ID);
    renderApp("/", { now: SUMMER_DAY });
    expect(await screen.findByRole("heading", { name: "С чего начнём?" })).toBeInTheDocument();
    expect(root.dataset.theme).toBe(NEW_YEAR_THEME_ID);
    expect(decoration("garland")).not.toBeNull();
  });

  it("вместо исчезнувшей сохранённой темы показывает тему по дате", async () => {
    saveThemeChoice("halloween");
    renderApp("/", { now: SUMMER_DAY });
    expect(await screen.findByRole("heading", { name: "С чего начнём?" })).toBeInTheDocument();
    expect(root.dataset.theme).toBe(OCTOPUS_THEME_ID);
  });
});
