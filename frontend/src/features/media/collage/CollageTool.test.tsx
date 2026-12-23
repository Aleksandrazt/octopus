import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SERVICES } from "@/api/services";
import { mockEntry, mockPhoto, resetDiary } from "@/mocks/diary";
import { mockImage, mockWork, resetMuseum } from "@/mocks/museum";
import { mockIllustration, mockPublication, resetPublications } from "@/mocks/publications";
import { imageFile, installCanvasStub, stubImageDecoding, type CanvasStub } from "@/test/media";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

let canvas: CanvasStub;
let downloads: string[];

beforeEach(() => {
  canvas = installCanvasStub();
  stubImageDecoding({ width: 400, height: 300 });
  downloads = [];
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: () => "blob:test" });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => undefined });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.download);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openCollage(count = 3) {
  const view = renderApp("/media/collage");
  const input = await screen.findByLabelText("Выбрать фото");
  const files = Array.from({ length: count }, (_, index) => imageFile(`Фото ${index + 1}.jpg`));
  fireEvent.change(input, { target: { files } });
  await screen.findByRole("radiogroup", { name: "Сетка" });
  return view;
}

const drawnText = () =>
  canvas.calls2d.filter((call) => call.name === "fillText").map((call) => call.args[0]);

/** Высота, на которой последний раз нарисован текст подписи */
const captionY = (text: string) =>
  canvas.calls2d.filter((call) => call.name === "fillText" && call.args[0] === text).at(-1)
    ?.args[2] as number | undefined;

/** Холст в пикселях макета 4:5: точка указателя совпадает с точкой коллажа */
function surface() {
  const element = screen.getByTestId("collage-surface");
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 0, y: 0, width: 1080, height: 1350 }),
  );
  return element;
}

describe("коллаж", () => {
  it("открывается вкладкой раздела и раскладывает выбранные фото по сетке", async () => {
    const { user } = await openCollage(3);
    expect(screen.getByRole("link", { name: /Коллаж/ })).toHaveAttribute("href", "/media/collage");
    expect(screen.getByRole("radio", { name: "Сетка 2 × 2" })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    await user.click(screen.getByRole("radio", { name: "Большое слева и два" }));
    await user.click(screen.getByRole("radio", { name: "1:1" }));
    await user.click(screen.getByRole("radio", { name: "Фото" }));
    const photos = screen.getByRole("list", { name: "Подборка фото" });
    expect(within(photos).getAllByText("в коллаже")).toHaveLength(3);
  });

  it("добавляет подпись выбранным стилем и сохраняет коллаж файлом", async () => {
    const { user } = await openCollage(2);
    await user.click(screen.getByRole("radio", { name: "Подписи" }));
    await user.click(screen.getByRole("button", { name: "Добавить подпись" }));

    const text = screen.getByLabelText("Текст подписи");
    await user.clear(text);
    await user.type(text, "Лето у моря");
    await user.click(screen.getByRole("radio", { name: "Журнальный" }));
    await waitFor(() => expect(drawnText()).toContain("ЛЕТО У МОРЯ"));

    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]).toMatch(/^Коллаж .+\.jpg$/);
  });

  it("отменяет правку и удаляет подпись", async () => {
    const { user } = await openCollage(1);
    await user.click(screen.getByRole("radio", { name: "Подписи" }));
    await user.click(screen.getByRole("button", { name: "Добавить подпись" }));
    expect(screen.getByLabelText("Текст подписи")).toHaveValue("Подпись");

    await user.click(screen.getByRole("button", { name: "Отменить (Ctrl+Z)" }));
    expect(screen.queryByLabelText("Текст подписи")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Повторить (Ctrl+Y)" }));
    expect(screen.getByLabelText("Текст подписи")).toHaveValue("Подпись");

    await user.click(screen.getByRole("button", { name: "Удалить подпись" }));
    expect(screen.queryByLabelText("Текст подписи")).not.toBeInTheDocument();
    canvas.calls2d.length = 0;
    await user.click(screen.getByRole("radio", { name: "Сетка" }));
    await user.click(screen.getByRole("radio", { name: "16:9" }));
    await waitFor(() => expect(canvas.calls2d.length).toBeGreaterThan(0));
    expect(drawnText()).not.toContain("Подпись");
  });

  it("двигает подпись мышью, и медленное перетаскивание отменяется одним шагом", async () => {
    const { user } = await openCollage(2);
    await user.click(screen.getByRole("radio", { name: "Подписи" }));
    await user.click(screen.getByRole("button", { name: "Добавить подпись" }));
    await waitFor(() => expect(captionY("Подпись")).toBeDefined());
    const start = captionY("Подпись") as number;
    const area = surface();

    // Пауза посреди жеста дольше склейки правок ползунка не дробит шаг отмены
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000);
    fireEvent.pointerDown(area, { clientX: 540, clientY: start });
    fireEvent.pointerMove(area, { clientX: 540, clientY: start - 300 });
    now.mockReturnValue(15_000);
    fireEvent.pointerMove(area, { clientX: 540, clientY: start - 700 });
    fireEvent.pointerUp(area);
    await waitFor(() => expect(captionY("Подпись")).toBeLessThan(start - 600));

    await user.click(screen.getByRole("button", { name: "Отменить (Ctrl+Z)" }));
    await waitFor(() => expect(captionY("Подпись")).toBeCloseTo(start, 0));
    // Подпись осталась: отменилось только перетаскивание
    expect(screen.getByLabelText("Текст подписи")).toHaveValue("Подпись");
  });

  it("выбирает ячейку на холсте и правит её фото в панели «Фото»", async () => {
    const { user } = await openCollage(3);
    const area = surface();
    // Движение без нажатия ничего не меняет
    fireEvent.pointerMove(area, { clientX: 300, clientY: 300 });

    fireEvent.pointerDown(area, { clientX: 270, clientY: 340 });
    fireEvent.pointerMove(area, { clientX: 320, clientY: 380 });
    fireEvent.pointerCancel(area);
    expect(await screen.findByText(/Ячейка 1: нажми на фото/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Увеличение"), { target: { value: "200" } });
    expect(screen.getByText("200%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Поменять с предыдущей ячейкой" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Поменять со следующей ячейкой" }));
    expect(screen.getByText(/Ячейка 2: нажми на фото/)).toBeInTheDocument();
    expect(screen.getByText("200%")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Освободить ячейку" }));
    expect(screen.queryByLabelText("Увеличение")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Фото 3:/ }));
    expect(screen.getByLabelText("Увеличение")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Убрать из подборки: Фото 1.jpg" }));
    const photos = screen.getByRole("list", { name: "Подборка фото" });
    expect(within(photos).getAllByRole("listitem")).toHaveLength(2);

    // Щелчок мимо ячеек снимает выбор
    fireEvent.pointerDown(area, { clientX: 2, clientY: 2 });
    expect(await screen.findByText(/Нажми на ячейку коллажа/)).toBeInTheDocument();
  });

  it("подсказывает выбрать ячейку, когда свободных нет", async () => {
    const { user } = await openCollage(4);
    await user.click(screen.getByRole("radio", { name: "Фото" }));
    await user.click(screen.getByRole("button", { name: /^Фото 1:/ }));
    expect(await screen.findByText(/Свободных ячеек нет/)).toBeInTheDocument();
  });

  it("меняет рамку, скругление и фон, сохраняет PNG и сообщает, что копировать нельзя", async () => {
    const { user } = await openCollage(2);
    fireEvent.change(screen.getByLabelText("Рамка"), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText("Скругление"), { target: { value: "20" } });
    const colors = screen.getAllByRole("radio", { name: /^Фон: #/ });
    await user.click(colors[2] as HTMLElement);
    expect(colors[2]).toHaveAttribute("aria-checked", "true");

    await user.click(screen.getByRole("radio", { name: "PNG" }));
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(downloads[0]).toMatch(/\.png$/));

    vi.stubGlobal("ClipboardItem", undefined);
    await user.click(screen.getByRole("button", { name: "Копировать" }));
    expect(await screen.findByText(/не умеет копировать картинки/)).toBeInTheDocument();
  });

  it("добавляет картинки, уже загруженные в дневник и музей", async () => {
    resetDiary([
      mockEntry({
        entry_date: "2026-12-10",
        title: "Прогулка",
        photos: [
          mockPhoto({ content_type: "image/png", caption: "Парк" }),
          mockPhoto({ content_type: "image/png", caption: "Пруд" }),
          // Видео и SVG инструмент не откроет: в выборе их нет
          mockPhoto({ content_type: "video/mp4", caption: "Ролик" }),
          mockPhoto({ caption: "Схема" }),
        ],
      }),
    ]);
    resetMuseum([mockWork({ title: "Звёздная ночь", images: [mockImage()] })]);
    const { user } = renderApp("/media/collage");

    await user.click(await screen.findByRole("button", { name: "Из приложения" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Картинки из приложения" }));
    const diary = within(await dialog.findByRole("list", { name: "Картинки: Дневник" }));
    expect(diary.getAllByRole("listitem")).toHaveLength(2);
    expect(dialog.getByRole("button", { name: "Добавить" })).toBeDisabled();
    await user.click(diary.getByRole("button", { name: "Парк" }));

    await user.click(dialog.getByRole("radio", { name: "Музей" }));
    const museum = within(await dialog.findByRole("list", { name: "Картинки: Музей" }));
    await user.click(museum.getByRole("button", { name: "Звёздная ночь" }));
    await user.click(dialog.getByRole("button", { name: "Добавить (2)" }));

    await screen.findByRole("radiogroup", { name: "Сетка" });
    await user.click(screen.getByRole("radio", { name: "Фото" }));
    const photos = within(screen.getByRole("list", { name: "Подборка фото" }));
    expect(
      photos.getByRole("button", { name: "Убрать из подборки: Парк.png" }),
    ).toBeInTheDocument();
    expect(
      photos.getByRole("button", { name: "Убрать из подборки: Звёздная ночь.png" }),
    ).toBeInTheDocument();
  });

  it("отбирает картинки публикаций по источнику, тегу и поиску", async () => {
    resetPublications([
      mockPublication({
        title: "Солярис",
        source_key: `tracker:${crypto.randomUUID()}`,
        tags: ["кино"],
        illustrations: [mockIllustration("Кадр")],
      }),
      mockPublication({ title: "Своя", illustrations: [mockIllustration("Набросок")] }),
    ]);
    const { user } = renderApp("/media/collage");

    await user.click(await screen.findByRole("button", { name: "Из приложения" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Картинки из приложения" }));
    await user.click(dialog.getByRole("radio", { name: "Публикации" }));
    const grid = () => within(dialog.getByRole("list", { name: "Картинки: Публикации" }));
    await dialog.findByRole("list", { name: "Картинки: Публикации" });
    expect(grid().getAllByRole("listitem")).toHaveLength(2);
    expect(grid().getByRole("button", { name: "Кадр" })).toHaveAttribute("title", "Кадр · Солярис");

    const filters = within(dialog.getByRole("group", { name: "Отбор картинок" }));
    await user.click(filters.getByRole("button", { name: "Из трекера" }));
    expect(grid().getAllByRole("listitem")).toHaveLength(1);
    expect(grid().getByRole("button", { name: "Кадр" })).toBeVisible();
    await user.click(filters.getByRole("button", { name: "#кино" }));
    expect(grid().getByRole("button", { name: "Кадр" })).toBeVisible();

    await user.click(filters.getByRole("button", { name: "Все" }));
    await user.type(dialog.getByRole("textbox", { name: "Поиск картинок" }), "набро");
    expect(grid().getAllByRole("listitem")).toHaveLength(1);
    expect(grid().getByRole("button", { name: "Набросок" })).toBeVisible();
    await user.type(dialog.getByRole("textbox", { name: "Поиск картинок" }), "к-нет");
    expect(dialog.getByText("По этому отбору картинок нет.")).toBeVisible();
  });

  it("не предлагает картинки приложения, если разделы с ними отключены", async () => {
    server.use(
      http.get("/api/check_all_services", () =>
        HttpResponse.json({
          gateway: { status: "ok" },
          ...Object.fromEntries(SERVICES.map((name) => [name, { status: "disabled" }])),
        }),
      ),
    );
    renderApp("/media/collage");

    expect(await screen.findByLabelText("Выбрать фото")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Из приложения" })).not.toBeInTheDocument(),
    );
  });

  it("сообщает о файле, который не открылся", async () => {
    const decode = stubImageDecoding();
    decode.mockRejectedValueOnce(new Error("bad"));
    renderApp("/media/collage");
    fireEvent.change(await screen.findByLabelText("Выбрать фото"), {
      target: { files: [imageFile("битое.png")] },
    });
    expect(await screen.findByText(/битое\.png/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Собери коллаж" })).toBeInTheDocument();
  });
});
