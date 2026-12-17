import { expect, test, type Page } from "@playwright/test";

/** Вставить в страницу картинку, нарисованную в самом браузере, как Ctrl+V из буфера */
async function pasteImage(page: Page, fileName: string) {
  await page.evaluate(async (name) => {
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 500;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Нет холста");
    }
    const sky = context.createLinearGradient(0, 0, 0, 500);
    sky.addColorStop(0, "#3b82f6");
    sky.addColorStop(1, "#fde68a");
    context.fillStyle = sky;
    context.fillRect(0, 0, 800, 500);
    context.fillStyle = "#14532d";
    context.fillRect(0, 350, 800, 150);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) {
      throw new Error("Нет картинки");
    }
    const data = new DataTransfer();
    data.items.add(new File([blob], name, { type: "image/png" }));
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
  }, fileName);
}

test.describe("фото и видео", () => {
  test("рисует пометки на вставленном скриншоте и сохраняет PNG", async ({ page }) => {
    await page.goto("/media");
    await expect(page.getByRole("heading", { name: "Новый снимок" })).toBeVisible();

    await pasteImage(page, "shot.png");
    const canvas = page.getByLabel("Скриншот с пометками");
    await expect(canvas).toBeVisible();

    const box = await canvas.boundingBox();
    if (!box) {
      throw new Error("Холст не показан");
    }
    await page.mouse.move(box.x + 60, box.y + 60);
    await page.mouse.down();
    await page.mouse.move(box.x + 220, box.y + 160, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByRole("button", { name: "Отменить (Ctrl+Z)" })).toBeEnabled();

    await page.keyboard.press("t");
    await page.mouse.click(box.x + 240, box.y + 180);
    await page.getByLabel("Текст подписи").fill("Сюда");
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Текст подписи")).toBeHidden();

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Сохранить" }).click();
    expect((await download).suggestedFilename()).toMatch(/^Скриншот .+\.png$/);
  });

  test("обрабатывает фото фильтром и сохраняет копию", async ({ page }) => {
    await page.goto("/media/photo");
    await expect(page.getByRole("heading", { name: "Сделай фото красивым" })).toBeVisible();
    await pasteImage(page, "Горы.png");

    await page.getByRole("radio", { name: "Нуар" }).click();
    await expect(page.getByText("Сила фильтра")).toBeVisible();
    await page.getByRole("radio", { name: "Настройки" }).click();
    await page.getByLabel("Зерно").fill("40");

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Сохранить" }).click();
    expect((await download).suggestedFilename()).toBe("Горы — обработано.jpg");
  });

  test("записывает экран и показывает готовую запись", async ({ page }) => {
    // Окно выбора экрана браузер в тестах не покажет: источник подменяется анимацией на холсте
    await page.addInitScript(() => {
      localStorage.setItem(
        "media.recorder.settings",
        JSON.stringify({ countdown: false, systemAudio: false, microphone: false, region: false }),
      );
      navigator.mediaDevices.getDisplayMedia = async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = 360;
        const context = canvas.getContext("2d");
        let frame = 0;
        setInterval(() => {
          frame += 1;
          if (context) {
            context.fillStyle = `hsl(${(frame * 7) % 360} 60% 45%)`;
            context.fillRect(0, 0, 640, 360);
          }
        }, 33);
        return canvas.captureStream(30);
      };
    });
    await page.goto("/media/recorder");

    await page.getByRole("button", { name: "Начать запись" }).click();
    await expect(page.getByRole("timer", { name: "Длительность записи" })).toBeVisible();
    await expect(page).toHaveTitle(/запись/);
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: "Остановить" }).click();

    await expect(page.getByRole("heading", { name: "Запись готова" })).toBeVisible();
    await expect(page).toHaveTitle("Осьминог");
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Сохранить" }).click();
    expect((await download).suggestedFilename()).toMatch(/^Запись экрана .+\.(mp4|webm)$/);
  });
});
