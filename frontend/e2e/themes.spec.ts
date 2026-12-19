import { expect, type Page, test } from "@playwright/test";

/** День в новогоднем сезоне: тема по умолчанию — новогодняя, со снегом */
const NEW_YEAR_EVE = new Date("2026-12-20T12:00:00");

const themeButton = (page: Page) => page.getByRole("button", { name: "Сменить тему" });
const isFocusVisible = (page: Page) =>
  themeButton(page).evaluate((button) => button.matches(":focus-visible"));

test.describe("темы", () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(NEW_YEAR_EVE);
    await page.goto("/");
  });

  test("снег идёт за содержимым и не закрывает текст", async ({ page }) => {
    const snow = page.locator('[data-decoration="snowfall"]');
    await expect(snow).toBeAttached();

    const zIndex = await snow.evaluate((layer) => Number(getComputedStyle(layer).zIndex));
    expect(zIndex).toBeLessThan(0);
  });

  test("после выбора темы мышью на кнопке нет рамки фокуса", async ({ page }) => {
    await themeButton(page).click();
    await page.getByRole("menuitemradio", { name: "Осьминог" }).click();

    await expect(themeButton(page)).toBeFocused();
    expect(await isFocusVisible(page)).toBe(false);
  });

  test("после выбора темы с клавиатуры рамка фокуса видна", async ({ page }) => {
    await themeButton(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitemradio", { name: "Осьминог" })).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(page.locator("html")).toHaveAttribute("data-theme", "octopus");
    await expect(themeButton(page)).toBeFocused();
    expect(await isFocusVisible(page)).toBe(true);
  });
});
