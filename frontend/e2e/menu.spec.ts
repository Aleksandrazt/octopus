import { expect, test } from "@playwright/test";

import { SECTION_LIST } from "../src/app/sections";

test.describe("меню входа", () => {
  test("показывает разделы и состояние Gateway", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { name: "С чего начнём?" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Сервисы: Gateway подключён" })).toBeVisible();
    // Карточка на каждый раздел из реестра: новый раздел не требует править тест
    await expect(page.getByRole("main").getByRole("link")).toHaveCount(
      SECTION_LIST.filter((section) => !section.tabOf).length,
    );
  });

  test("открывает раздел из бокового меню", async ({ page }) => {
    await page.goto("/");

    await page.getByRole("navigation").getByRole("link", { name: "Учётные данные" }).click();
    await expect(page).toHaveURL(/\/credentials$/);
    await expect(page.getByRole("link", { name: /Wi-Fi дома/ })).toBeVisible();
  });

  test("страницы не прокручиваются целиком, только свои области", async ({ page }) => {
    // Абсолютные элементы разделов (подписи sr-only, открытый список сервисов) не должны
    // растягивать документ: иначе рядом с прокруткой раздела появляется вторая
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.goto("/diary/progress");
    const overflow = () =>
      page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);

    await page.getByRole("button", { name: /^Сервисы:/ }).click();
    await expect(page.getByRole("dialog", { name: "Состояние сервисов" })).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");

    await page.getByRole("link", { name: "Спорт" }).click();
    await expect(page.getByRole("heading", { name: "Спорт" })).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
  });

  test("в узком окне открывает разделы из выдвижного меню @mobile", async ({ page }) => {
    await page.goto("/");

    await page.getByRole("button", { name: "Открыть меню" }).click();
    const drawer = page.getByRole("dialog", { name: "Разделы" });
    await drawer.getByRole("link", { name: "Учётные данные" }).click();

    await expect(drawer).toBeHidden();
    await expect(page).toHaveURL(/\/credentials$/);
  });

  test("в узком окне открытая вкладка трекера не остаётся за краем @mobile", async ({ page }) => {
    await page.goto("/tracker/playlists");

    const shelves = page.getByRole("navigation", { name: "Разделы трекера" });
    await expect(shelves.getByRole("link", { name: "Плейлисты" })).toBeInViewport({ ratio: 1 });
  });

  test("в узком окне выбранный статус трекера виден после перезагрузки @mobile", async ({
    page,
  }) => {
    await page.goto("/tracker/books?status=dropped");

    const status = page.getByRole("button", { name: "Бросила", pressed: true });
    await expect(status).toBeInViewport({ ratio: 1 });
  });

  test("в узком окне папки сворачиваются после выбора @mobile", async ({ page }) => {
    await page.goto("/notes");
    await page.getByRole("button", { name: "Папки и теги" }).click();
    const folders = page.getByRole("navigation", { name: "Папки" });
    await folders
      .getByRole("button", { name: /Путешествия/ })
      .first()
      .click();

    await expect(folders).toBeHidden();
    await expect(page.getByRole("button", { name: /Папки и теги.*Путешествия/ })).toBeVisible();
  });
});
