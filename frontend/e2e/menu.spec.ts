import { expect, test } from "@playwright/test";

import { SECTION_IDS } from "../src/app/sections";

test.describe("меню входа", () => {
  test("показывает разделы и состояние Gateway", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { name: "С чего начнём?" })).toBeVisible();
    await expect(page.getByText("Gateway подключён")).toBeVisible();
    // Карточка на каждый раздел из реестра: новый раздел не требует править тест
    await expect(page.getByRole("main").getByRole("link")).toHaveCount(SECTION_IDS.length);
  });

  test("открывает раздел из бокового меню", async ({ page }) => {
    await page.goto("/");

    await page.getByRole("navigation").getByRole("link", { name: "Учётные данные" }).click();
    await expect(page).toHaveURL(/\/credentials$/);
    await expect(page.getByRole("link", { name: /Wi-Fi дома/ })).toBeVisible();
  });

  test("страницы не прокручиваются целиком, только свои области", async ({ page }) => {
    // Абсолютные элементы разделов (подписи sr-only, раскрытый статус Gateway) не должны
    // растягивать документ: иначе рядом с прокруткой раздела появляется вторая
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.goto("/diary/progress");
    await page.locator("aside details summary").click();
    await page.getByRole("link", { name: "Спорт" }).click();
    await expect(page.getByRole("heading", { name: "Спорт" })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollHeight - window.innerHeight,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("в узком окне открывает разделы из выдвижного меню @mobile", async ({ page }) => {
    await page.goto("/");

    await page.getByRole("button", { name: "Открыть меню" }).click();
    const drawer = page.getByRole("dialog", { name: "Разделы" });
    await drawer.getByRole("link", { name: "Учётные данные" }).click();

    await expect(drawer).toBeHidden();
    await expect(page).toHaveURL(/\/credentials$/);
  });
});
