import { expect, test } from "@playwright/test";

test.describe("покупки", () => {
  test("добавляет покупку и сортирует список по цене и категориям", async ({ page }) => {
    await page.goto("/wishlist");
    await expect(page.getByRole("listitem", { name: "Беговые кроссовки" })).toBeVisible();

    await page.getByRole("button", { name: "Добавить" }).click();
    const dialog = page.getByRole("dialog", { name: "Новая покупка" });
    await dialog.getByLabel("Название").fill("Палатка");
    await dialog.getByLabel("Ссылка").fill("https://tents.example/a");
    await dialog.getByLabel("Цена").fill("99 000");
    await dialog.getByLabel("Категория").fill("Походы");
    await dialog.getByRole("button", { name: "Добавить" }).click();
    await expect(page.getByText("Покупка добавлена")).toBeVisible();

    await page.getByRole("combobox", { name: "Сортировка" }).selectOption("expensive");
    // Цены разных валют не сравниваются: внутри рублей палатка самая дорогая
    const rubles = page.getByRole("region", { name: "российский рубль" });
    await expect(rubles.locator("li[aria-label]").first()).toHaveAttribute("aria-label", "Палатка");
    await expect(page.getByRole("heading", { name: "доллар США" })).toBeVisible();
    await expect(page).toHaveURL(/sort=expensive/);

    await page.getByRole("combobox", { name: "Сортировка" }).selectOption("category");
    await expect(page.getByRole("heading", { name: "Походы" })).toBeVisible();
  });

  test("отмечает покупку купленной и находит её во вкладке «Куплено»", async ({ page }) => {
    await page.goto("/wishlist");

    await page.getByRole("button", { name: "Куплено: Беговые кроссовки" }).click();
    await expect(page.getByRole("listitem", { name: "Беговые кроссовки" })).toBeHidden();

    await page.getByRole("button", { name: "Куплено", exact: true }).click();
    await expect(page.getByRole("listitem", { name: "Беговые кроссовки" })).toBeVisible();
  });
});
