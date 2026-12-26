import { screen, within } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderApp } from "@/test/renderApp";
import {
  applyChosenTheme,
  createThemeRegistry,
  NEW_YEAR_THEME_ID,
  OCTOPUS_THEME_ID,
  savePaletteChoice,
  saveThemeChoice,
  SYSTEM_PALETTE,
  tokenVariable,
} from "@/theme";

const NEW_YEAR_EVE = new Date(2026, 11, 31);
const SUMMER_DAY = new Date(2026, 6, 1);

const root = document.documentElement;

function decoration(name: string): Element | null {
  return document.querySelector(`[data-decoration="${name}"]`);
}

afterEach(() => {
  root.removeAttribute("style");
  delete root.dataset.colorScheme;
  delete root.dataset.theme;
  vi.unstubAllGlobals();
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
    const themes = await screen.findByRole("group", { name: "Оформление" });
    expect(within(themes).getAllByRole("menuitemradio")).toHaveLength(2);
    expect(screen.getByRole("menuitemradio", { name: "Новогоднее" })).toBeChecked();
    expect(screen.getByRole("menuitemradio", { name: "Как в оформлении" })).toBeChecked();

    await user.click(screen.getByRole("menuitemradio", { name: "Обычное" }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(root.dataset.theme).toBe(OCTOPUS_THEME_ID);
    expect(decoration("snowfall")).toBeNull();
    unmount();

    renderApp("/", { now: NEW_YEAR_EVE });
    expect(await screen.findByRole("heading", { name: "С чего начнём?" })).toBeInTheDocument();
    expect(root.dataset.theme).toBe(OCTOPUS_THEME_ID);
  });

  it("цветовая схема меняет цвета, но не украшения, и переживает перезагрузку", async () => {
    const { user, unmount } = renderApp("/", { now: NEW_YEAR_EVE });
    const sidebar = (await screen.findAllByRole("complementary"))[0] as HTMLElement;
    await user.click(within(sidebar).getByRole("button", { name: "Сменить тему" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Светлая" }));

    expect(root.dataset.colorScheme).toBe("light");
    expect(root.style.getPropertyValue(tokenVariable("panel"))).toBe("#ffffff");
    expect(root.dataset.theme).toBe(NEW_YEAR_THEME_ID);
    expect(decoration("garland")).not.toBeNull();
    unmount();
    root.removeAttribute("style");

    applyChosenTheme(createThemeRegistry(), root, NEW_YEAR_EVE);
    expect(root.dataset.colorScheme).toBe("light");
  });

  it("тёмная схема убирает собственные цвета новогоднего оформления", async () => {
    savePaletteChoice("dark");
    renderApp("/", { now: NEW_YEAR_EVE });
    expect(await screen.findByRole("heading", { name: "С чего начнём?" })).toBeInTheDocument();
    expect(root.style.getPropertyValue(tokenVariable("accent"))).toBe("");
    expect(decoration("snowfall")).not.toBeNull();
  });

  it("схема «Как в системе» следует за системой без перезагрузки", async () => {
    const listeners = new Set<() => void>();
    const query = {
      matches: true,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    };
    const other = { ...query, matches: false };
    vi.stubGlobal("matchMedia", (text: string) => (text.includes("color-scheme") ? query : other));
    savePaletteChoice(SYSTEM_PALETTE);
    renderApp("/", { now: SUMMER_DAY });
    expect(await screen.findByRole("heading", { name: "С чего начнём?" })).toBeInTheDocument();
    expect(root.dataset.colorScheme).toBe("dark");

    query.matches = false;
    act(() => listeners.forEach((listener) => listener()));
    expect(root.dataset.colorScheme).toBe("light");
  });

  it("вместо исчезнувшей схемы показывает цвета оформления", async () => {
    savePaletteChoice("sepia");
    renderApp("/", { now: SUMMER_DAY });
    expect(await screen.findByRole("heading", { name: "С чего начнём?" })).toBeInTheDocument();
    expect(root.dataset.colorScheme).toBe("dark");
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
