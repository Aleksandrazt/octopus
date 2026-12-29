import { expect, test } from "@playwright/test";

import { SECTION_LIST } from "../src/app/sections";

// Проект offline: интерфейс без моков, прокси ведёт на адрес, где Gateway не запущен
test.describe("без Gateway", () => {
  test("помечает разделы без связи", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("button", { name: "Сервисы: Gateway недоступен" })).toBeVisible();
    // Разделы, которые работают целиком в браузере, от Gateway не зависят
    const dependent = SECTION_LIST.filter(
      (section) => section.services.length > 0 && !section.tabOf,
    );
    await expect(page.getByText("нет связи")).toHaveCount(dependent.length);
  });

  test("объясняет, почему не загрузился список", async ({ page }) => {
    await page.goto("/credentials");

    await expect(page.getByText(/Не удалось загрузить/)).toBeVisible({ timeout: 15_000 });
  });
});
