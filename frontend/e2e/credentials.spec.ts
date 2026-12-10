import { expect, test } from "@playwright/test";

test.describe("учётные данные", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/credentials");
    await expect(page.getByRole("link", { name: /Wi-Fi дома/ })).toBeVisible();
  });

  test("ищет и фильтрует записи", async ({ page }) => {
    const list = page.getByRole("list", { name: "Записи" });

    await page.getByPlaceholder(/Поиск по названию/).fill("docker");
    await expect(list.getByRole("link")).toHaveCount(1);
    await expect(list.getByRole("link", { name: /Docker Hub/ })).toBeVisible();

    await page.getByPlaceholder(/Поиск по названию/).fill("");
    await page.getByRole("button", { name: "API-ключ" }).click();
    await expect(list.getByRole("link", { name: /Wi-Fi дома/ })).toBeHidden();
    await expect(list.getByRole("link", { name: /OpenAI/ })).toBeVisible();
  });

  test("показывает значение только по запросу", async ({ page }) => {
    await page.getByRole("link", { name: /Wi-Fi дома/ }).click();

    await expect(page.getByText("••••••••••••")).toBeVisible();
    await page.getByRole("button", { name: "Показать" }).click();
    await expect(page.getByText("••••••••••••")).toBeHidden();
    await page.getByRole("button", { name: "Скрыть" }).click();
    await expect(page.getByText("••••••••••••")).toBeVisible();
  });

  test("создаёт, меняет и удаляет запись", async ({ page }) => {
    await page.getByRole("button", { name: "Новая запись" }).click();
    const form = page.getByRole("dialog");
    await form.getByLabel("Название").fill("E2E запись");
    await form.getByLabel("Значение").fill("e2e-secret");
    await form.getByRole("button", { name: "Сохранить" }).click();
    await expect(page.getByRole("heading", { name: "E2E запись" })).toBeVisible();

    await page.getByRole("button", { name: "Изменить" }).click();
    await form.getByLabel("Название").fill("E2E запись 2");
    await form.getByRole("button", { name: "Сохранить" }).click();
    await expect(page.getByRole("heading", { name: "E2E запись 2" })).toBeVisible();

    await page.getByRole("button", { name: "Удалить" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Удалить" }).click();
    await expect(page).toHaveURL(/\/credentials$/);
    await expect(page.getByRole("link", { name: /E2E запись/ })).toBeHidden();
  });

  test("не сохраняет форму с ошибками", async ({ page }) => {
    await page.getByRole("button", { name: "Новая запись" }).click();
    const form = page.getByRole("dialog");
    await form.getByLabel("Адрес").fill("javascript:alert(1)");
    await form.getByRole("button", { name: "Сохранить" }).click();

    await expect(form.getByLabel("Название")).toHaveAttribute("aria-invalid", "true");
    await expect(form.getByLabel("Адрес")).toHaveAttribute("aria-invalid", "true");
    await expect(form).toBeVisible();
  });

  test("в узком окне показывает список и запись по очереди @mobile", async ({ page }) => {
    await page.getByRole("link", { name: /Wi-Fi дома/ }).click();

    await expect(page.getByRole("heading", { name: "Wi-Fi дома" })).toBeVisible();
    await expect(page.getByPlaceholder(/Поиск по названию/)).toBeHidden();

    await page.getByRole("main").getByRole("link", { name: "Учётные данные" }).click();
    await expect(page.getByPlaceholder(/Поиск по названию/)).toBeVisible();
  });
});
