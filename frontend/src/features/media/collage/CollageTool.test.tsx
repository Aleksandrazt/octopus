import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { imageFile, installCanvasStub, stubImageDecoding, type CanvasStub } from "@/test/media";
import { renderApp } from "@/test/renderApp";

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
