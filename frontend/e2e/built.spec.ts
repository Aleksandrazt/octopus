import { expect, test } from "@playwright/test";

/**
 * Собранная версия: сборка переписывает light-dark() под старые браузеры, поэтому цвета светлой схемы
 * проверяются на ней, а не на dev-сервере
 */
test.describe("собранная версия", () => {
  for (const { palette, color } of [
    { palette: "light", color: "rgb(143, 179, 217)" },
    { palette: "dark", color: "rgb(255, 255, 255)" },
  ]) {
    test(`цвета следуют схеме ${palette}`, async ({ page }) => {
      await page.addInitScript((id) => {
        localStorage.setItem("octopus.theme", "new-year");
        localStorage.setItem("octopus.palette", id);
      }, palette);
      await page.goto("/");

      const snowflake = page.locator(".new-year-snowflake").first();
      await expect(snowflake).toHaveCSS("background-color", color);
    });
  }
});
