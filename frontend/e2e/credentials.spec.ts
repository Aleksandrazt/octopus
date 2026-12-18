import { expect, test } from "@playwright/test";

test.describe("учётные данные", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/credentials");
    await expect(page.getByRole("link", { name: /Wi-Fi дома/ })).toBeVisible();
  });

  test("ищет и фильтрует записи", async ({ page }) => {
    await page.getByPlaceholder(/Поиск по названию/).fill("docker");
    await expect(page.getByRole("link", { name: /Docker Hub/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /GitHub/ })).toBeHidden();

    await page.getByPlaceholder(/Поиск по названию/).fill("");
    await page.getByRole("button", { name: "API-ключ" }).click();
    await expect(page.getByRole("link", { name: /Wi-Fi дома/ })).toBeHidden();
    await expect(page.getByRole("link", { name: /Unsplash/ })).toBeVisible();
  });

  test("раскладывает записи по группам и отбирает одну группу", async ({ page }) => {
    const publications = page.getByRole("list", { name: "Публикации" });
    await expect(publications.getByRole("link")).toHaveCount(3);
    await expect(page.getByRole("list", { name: "Без группы" })).toContainText("Wi-Fi дома");

    await page.getByRole("combobox", { name: "Группа" }).selectOption("Разработка");
    await expect(page.getByRole("link", { name: /Unsplash/ })).toBeHidden();
    await expect(page.getByRole("list", { name: "Записи" }).getByRole("link")).toHaveCount(4);
  });

  test("копирует значение прямо из списка", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    await page.getByRole("button", { name: "Копировать значение: GitHub" }).click();

    await expect(page.getByText("Значение скопировано")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("gh-pass-2026!");
    await expect(page).toHaveURL(/\/credentials$/);
  });

  test("выгружает записи в зашифрованный файл и загружает их обратно", async ({ page }) => {
    const passphrase = "пароль-выгрузки-e2e";
    await page.getByRole("button", { name: "Экспорт в файл" }).click();
    const form = page.getByRole("dialog");
    await form.getByLabel("Пароль файла").fill(passphrase);
    await form.getByLabel("Пароль ещё раз").fill(passphrase);
    const download = page.waitForEvent("download");
    await form.getByRole("button", { name: "Выгрузить" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^credentials-\d{4}-\d{2}-\d{2}\.encrypted\.json$/);

    await page.getByLabel("Файл импорта").setInputFiles(await file.path());
    const unlock = page.getByRole("dialog");
    await unlock.getByLabel("Пароль файла").fill(passphrase);
    await unlock.getByRole("button", { name: "Импортировать" }).click();
    await expect(page.getByText("Импорт завершён: создано 0, обновлено 9")).toBeVisible();
  });

  test("сохраняет сервер из строки ssh и копирует её из списка", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const command = "ssh -p 2763 ops@198.51.100.7";

    await page.getByRole("button", { name: "Новая запись", exact: true }).click();
    const form = page.getByRole("dialog");
    await form.getByLabel("Название").fill("Стенд E2E");
    await form.getByLabel("Вид").selectOption("Сервер");
    await form.getByRole("button", { name: "+ Строка подключения" }).click();
    await form.getByLabel("Значение поля 1").fill(command);
    await form.getByLabel("Пароль администратора").focus();
    await expect(form.getByLabel("Пользователь")).toHaveValue("ops");
    await expect(form.getByLabel("Значение поля 3")).toHaveValue("2763");
    await form.getByLabel("Пароль администратора").fill("root-e2e");
    await form.getByRole("button", { name: "Сохранить" }).click();
    await expect(page.getByRole("heading", { name: "Стенд E2E" })).toBeVisible();
    await expect(page.getByRole("main").getByText("198.51.100.7", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Копировать строка подключения: Стенд E2E" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(command);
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
    await page.getByRole("button", { name: "Новая запись", exact: true }).click();
    const form = page.getByRole("dialog");
    await form.getByLabel("Название").fill("E2E запись");
    await form.getByLabel("Пароль", { exact: true }).fill("e2e-secret");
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
    await page.getByRole("button", { name: "Новая запись", exact: true }).click();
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
