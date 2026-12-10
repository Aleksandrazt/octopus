import { expect, test } from "@playwright/test";

// Проект offline: интерфейс без моков, прокси ведёт на адрес, где Gateway не запущен
test.describe("без Gateway", () => {
  test("помечает разделы без связи", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByText("Gateway недоступен")).toBeVisible();
    await expect(page.getByText("нет связи")).toHaveCount(6);
  });

  test("объясняет, почему не загрузился список", async ({ page }) => {
    await page.goto("/credentials");

    await expect(page.getByText(/Не удалось загрузить/)).toBeVisible({ timeout: 15_000 });
  });
});
