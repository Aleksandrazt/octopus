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

  test("открывает готовый раздел и заглушку неготового", async ({ page }) => {
    await page.goto("/");

    await page
      .getByRole("main")
      .getByRole("link", { name: /Сценарии/ })
      .click();
    await expect(page.getByText(/появится в следующих задачах/)).toBeVisible();

    await page.getByRole("navigation").getByRole("link", { name: "Учётные данные" }).click();
    await expect(page).toHaveURL(/\/credentials$/);
    await expect(page.getByRole("link", { name: /Wi-Fi дома/ })).toBeVisible();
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
