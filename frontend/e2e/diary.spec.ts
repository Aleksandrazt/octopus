import { expect, test } from "@playwright/test";

/** Крошечный PNG 1×1: загрузка проходит через настоящий input type=file */
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==",
  "base64",
);

test.describe("дневник", () => {
  test("открывает день из календаря и вспоминает прошлый год", async ({ page }) => {
    await page.goto("/diary");
    await expect(page.getByRole("region", { name: "В этот день" })).toContainText("1 год назад");

    await page
      .getByRole("link", { name: /записей 1, фото 1/ })
      .first()
      .click();
    // День открывается в режиме просмотра: правка — только по кнопке «Изменить»
    await expect(page.getByRole("button", { name: "Изменить" }).first()).toBeVisible();
    await expect(page.getByLabel("Заголовок")).toHaveCount(0);

    await page.getByRole("link", { name: "Год назад", exact: true }).click();
    await expect(page).toHaveURL(/\/diary\/day\/\d{4}-\d{2}-\d{2}$/);
  });

  test("прикрепляет фото к новой заметке, ставит тег и находит фото по тегу", async ({ page }) => {
    await page.goto("/diary/day/2026-01-10");
    await page.getByRole("button", { name: "Новая запись" }).click();
    await page.getByLabel("Заметка").fill("Катались на лыжах");
    await page.getByRole("button", { name: "Сохранить" }).click();
    await expect(page.getByText("Запись сохранена")).toBeVisible();
    await expect(page.getByText("Катались на лыжах")).toBeVisible();
    await page.getByRole("button", { name: "Изменить" }).click();

    await page.getByLabel("Файлы фото и видео").setInputFiles([
      { name: "ski.png", mimeType: "image/png", buffer: PIXEL_PNG },
      { name: "slope.mp4", mimeType: "video/mp4", buffer: Buffer.from("mp4") },
    ]);
    await expect(page.getByText("Добавлено: 1 фото и 1 видео")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Открыть видео: Видео без подписи" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Изменить фото" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Теги").fill("Лыжи");
    await dialog.getByLabel("Теги").press("Enter");
    await dialog.getByRole("button", { name: "Сохранить" }).click();
    await page.getByRole("link", { name: "#лыжи" }).click();

    await expect(page.getByRole("heading", { name: "#лыжи" })).toBeVisible();
    // Фото открывается поверх страницы, а к дню ведёт кнопка в просмотрщике
    await page.getByRole("link", { name: /10 января 2026/ }).click();
    const viewer = page.getByRole("dialog");
    await expect(viewer).toBeVisible();
    await expect(page).toHaveURL(/\/diary\/photos\//);
    await viewer.getByRole("link", { name: /Перейти к дню · 10 января 2026/ }).click();
    await expect(page).toHaveURL(/\/diary\/day\/2026-01-10$/);
    await expect(viewer).toHaveCount(0);
  });
});
