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
    // Фото открывается поверх страницы, а к записи ведёт кнопка в просмотрщике
    await page.getByRole("link", { name: /10 января 2026/ }).click();
    const viewer = page.getByRole("dialog");
    await expect(viewer).toBeVisible();
    await expect(page).toHaveURL(/\/diary\/photos\//);
    await viewer.getByRole("link", { name: /Перейти к записи · 10 января 2026/ }).click();
    await expect(page).toHaveURL(/\/diary\/day\/2026-01-10\?entry=/);
    await expect(viewer).toHaveCount(0);
  });

  test("открывает по фото нужную запись, а не начало дня", async ({ page }) => {
    await page.goto("/diary/day/2026-01-11");
    await page.getByRole("button", { name: "Новая запись" }).click();
    await page.getByLabel("Заголовок").fill("Длинное утро");
    await page.getByLabel("Заметка").fill("Долгий рассказ об утре.\n".repeat(80));
    await page.getByRole("button", { name: "Сохранить" }).click();
    await expect(page.getByRole("article", { name: "Длинное утро" })).toBeVisible();

    await page.getByRole("button", { name: "Ещё запись" }).click();
    await page.getByLabel("Заголовок").fill("Вечер у моря");
    await page
      .getByLabel("Файлы фото и видео")
      .setInputFiles({ name: "sea.png", mimeType: "image/png", buffer: PIXEL_PNG });
    const evening = page.getByRole("article", { name: "Вечер у моря" });
    await expect(evening).toBeVisible();
    // Длинная запись свёрнута, раскрывается целиком и сворачивается обратно
    const morning = page.getByRole("article", { name: "Длинное утро" });
    const height = async () => (await morning.boundingBox())?.height ?? 0;
    expect(await height()).toBeLessThan(400);
    await morning.getByRole("button", { name: "Показать полностью" }).click();
    expect(await height()).toBeGreaterThan(1500);
    // Из начала длинного текста навигация сразу переносит к вечерней записи
    await page.getByRole("navigation", { name: "Перейти к записи" }).getByText("Вечер").click();
    await expect(evening).toBeInViewport();
    // Запись осталась на месте черновика — под утренней
    await expect(page.getByRole("region", { name: "Записи дня" }).getByRole("article")).toHaveCount(
      2,
    );
    await expect(
      page.getByRole("region", { name: "Записи дня" }).getByRole("article").last(),
    ).toHaveAccessibleName("Вечер у моря");

    await page.getByRole("button", { name: "Изменить фото" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Теги").fill("закат");
    await dialog.getByLabel("Теги").press("Enter");
    await dialog.getByRole("button", { name: "Сохранить" }).click();
    await page.getByRole("link", { name: "#закат" }).click();
    await page.getByRole("link", { name: /11 января 2026/ }).click();
    await page.getByRole("link", { name: /Перейти к записи/ }).click();

    await expect(evening).toBeInViewport();
    await expect(page.getByRole("heading", { name: "Длинное утро" })).not.toBeInViewport();
  });

  test("листает стрелками названия записей, которые не поместились", async ({ page }) => {
    await page.goto("/diary/day/2026-01-12");
    for (let number = 1; number <= 7; number += 1) {
      await page.getByRole("button", { name: /^(Новая|Ещё) запись$/ }).click();
      await page.getByLabel("Заголовок").fill(`Очень длинное название записи ${number}`);
      await page.getByRole("button", { name: "Сохранить" }).click();
      await expect(
        page.getByRole("article", { name: `Очень длинное название записи ${number}` }),
      ).toBeVisible();
    }
    const nav = page.getByRole("navigation", { name: "Перейти к записи" });
    const last = nav.getByRole("button", { name: /записи 7$/ });
    const next = nav.getByRole("button", { name: "Следующие записи" });
    await expect(last).not.toBeInViewport();
    await expect(nav.getByRole("button", { name: "Предыдущие записи" })).toHaveCount(0);

    await expect(async () => {
      if (await next.isVisible()) await next.click();
      await expect(next).toHaveCount(0, { timeout: 700 });
    }).toPass();
    await expect(last).toBeInViewport({ ratio: 1 });
    await last.click();
    await expect(page.getByRole("article", { name: /записи 7$/ })).toBeInViewport();
    await expect(nav.getByRole("button", { name: "Предыдущие записи" })).toBeVisible();
  });

  test("на телефоне показывает вес в таблице тренировок без прокрутки вбок @mobile", async ({
    page,
  }) => {
    await page.goto("/diary/progress");
    await page.getByRole("link", { name: "Спорт", exact: true }).click();
    const table = page.getByRole("table").first();
    await expect(table.getByRole("columnheader", { name: "Рабочий вес" })).toBeVisible();
    const hidden = await table.evaluate(({ parentElement: box }) =>
      box ? box.scrollWidth - box.clientWidth : -1,
    );
    expect(hidden).toBe(0);
  });
});
