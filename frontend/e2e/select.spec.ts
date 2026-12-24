import { expect, test } from "@playwright/test";

test.describe("меню выбора", () => {
  test("Esc закрывает меню выбора, а не всё окно", async ({ page }) => {
    await page.goto("/tracker/books");
    await page.getByRole("button", { name: "Добавить", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const status = dialog.getByLabel("Статус");

    await status.click();
    await expect(dialog.locator("select:open")).toHaveCount(1);
    await page.keyboard.press("Escape");

    await expect(dialog.locator("select:open")).toHaveCount(0);
    await expect(dialog).toBeVisible();

    await status.click();
    await dialog.getByRole("option", { name: "Читаю" }).click();
    await expect(status).toHaveValue("in_progress");
  });
});
