import { expect, test } from "@playwright/test";

test.describe("разработка", () => {
  test("открывает задачу из папки проекта и передаёт её в разработку", async ({ page }) => {
    await page.goto("/development");
    await expect(page).toHaveURL(/\/development\/tasks$/);

    const folders = page.getByRole("navigation", { name: "Проекты Битрикс24" });
    await folders.getByRole("button", { name: /Сайт/ }).click();
    await expect(page).toHaveURL(/folder=7/);
    const tasks = page.getByRole("list", { name: "Задачи" });
    await expect(tasks.getByRole("link")).toHaveCount(2);

    await tasks.getByRole("link", { name: /Экспорт отчёта в Excel/ }).click();
    const card = page.getByRole("article");
    await expect(card.getByRole("heading", { name: "Экспорт отчёта в Excel" })).toBeVisible();
    await card.getByRole("checkbox", { name: "Передать комментарий Иван Петров" }).check();
    await card.getByLabel("Указания исполнителю").fill("Без миграций");
    await card.getByRole("button", { name: "Запустить разработку" }).click();
    await card.getByRole("link", { name: /Запуск принят/ }).click();

    await expect(page).toHaveURL(/\/development\/runs\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { name: "Экспорт отчёта в Excel" })).toBeVisible();
    await expect(page.getByRole("listitem", { name: "Ветка и реализация" })).toHaveAttribute(
      "data-state",
      "active",
    );
  });

  test("показывает Git репозитория и сохраняет набор env", async ({ page }) => {
    await page.goto("/development/repos");
    await page.getByRole("button", { name: "Добавить репозиторий" }).click();
    const dialog = page.getByRole("dialog", { name: "Новый репозиторий" });
    await dialog.getByLabel("Название").fill("web");
    await dialog.getByLabel("Папка с кодом").fill("F:\\Code\\web");
    await dialog.getByRole("button", { name: "Добавить" }).click();
    await expect(
      page.getByRole("list", { name: "Репозитории" }).getByText("web", { exact: true }),
    ).toBeVisible();

    await page
      .getByRole("navigation", { name: "Вкладки раздела" })
      .getByRole("link", { name: "Git", exact: true })
      .click();
    await expect(page).toHaveURL(/\/development\/git$/);
    await page
      .getByRole("navigation", { name: "Репозитории" })
      .getByRole("link", { name: /web/ })
      .click();
    const sync = page.getByRole("region", { name: "Синхронизация" });
    await expect(sync.getByText("feature/report", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("list", { name: "Слитые ветки" }).getByText("fix/old"),
    ).toBeVisible();

    await page
      .getByRole("navigation", { name: "Вкладки раздела" })
      .getByRole("link", { name: "Env", exact: true })
      .click();
    await expect(page).toHaveURL(/\/development\/env$/);
    await page
      .getByRole("navigation", { name: "Репозитории" })
      .getByRole("link", { name: /web/ })
      .click();
    await page.getByRole("button", { name: "Новый набор" }).click();
    const form = page.getByRole("dialog", { name: "Новый набор env" });
    await form.getByLabel("Название").fill("Локальный");
    await form.getByLabel("Содержимое").fill("DEBUG=1\nAPI_URL=http://localhost");
    await form.getByRole("button", { name: "Сохранить" }).click();
    const set = page.getByRole("article", { name: "Локальный" });
    await expect(set.getByText("API_URL")).toBeVisible();
  });

  test("связывает новый репозиторий с проектом Битрикс24", async ({ page }) => {
    await page.goto("/development/repos");
    await page.getByRole("button", { name: "Добавить репозиторий" }).click();
    const dialog = page.getByRole("dialog", { name: "Новый репозиторий" });
    await dialog.getByLabel("Название").fill("api");
    await dialog.getByLabel("Папка с кодом").fill("F:\\Code\\api");
    await dialog.getByRole("checkbox", { name: "Бэкенд" }).check();
    await dialog.getByRole("button", { name: "Добавить" }).click();

    const list = page.getByRole("list", { name: "Репозитории" });
    await expect(list.getByText("api", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Задачи" }).click();
    await expect(
      page
        .getByRole("navigation", { name: "Проекты Битрикс24" })
        .getByRole("button", { name: /Бэкенд.*api/ }),
    ).toBeVisible();
  });
});
