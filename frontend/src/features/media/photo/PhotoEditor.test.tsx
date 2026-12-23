import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mockEntry, mockPhoto, resetDiary } from "@/mocks/diary";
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
  vi.useRealTimers();
});

async function openPhoto(name = "Горы.jpg") {
  const view = renderApp("/media/photo");
  const input = await screen.findByLabelText("Открыть фото");
  fireEvent.change(input, { target: { files: [imageFile(name, "image/jpeg")] } });
  await screen.findByRole("radiogroup", { name: "Фильтры" });
  return view;
}

const slider = (name: string) => screen.getAllByLabelText(name)[0] as HTMLInputElement;

describe("фоторедактор", () => {
  it("открывает фото, уже загруженное в дневник", async () => {
    resetDiary([
      mockEntry({
        entry_date: "2026-12-10",
        photos: [mockPhoto({ content_type: "image/jpeg", caption: "Закат" })],
      }),
    ]);
    const { user } = renderApp("/media/photo");

    await user.click(await screen.findByRole("button", { name: "Из приложения" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Картинки из приложения" }));
    await user.click(await dialog.findByRole("button", { name: "Закат" }));

    expect(await screen.findByRole("radiogroup", { name: "Фильтры" })).toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: "Картинки из приложения" }),
    ).not.toBeInTheDocument();
  });

  it("показывает стартовый экран и сообщает о битом файле", async () => {
    const decode = stubImageDecoding();
    decode.mockRejectedValueOnce(new Error("bad"));
    renderApp("/media/photo");
    expect(
      await screen.findByRole("heading", { name: "Сделай фото красивым" }),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Открыть фото"), {
      target: { files: [imageFile("x.png")] },
    });
    expect(await screen.findByText(/формат не поддерживается/)).toBeInTheDocument();
  });

  it("применяет фильтр, его силу и сравнение с исходником", async () => {
    const { user } = await openPhoto();
    expect(screen.getByRole("button", { name: "До / после" })).toBeDisabled();

    await user.click(screen.getByRole("radio", { name: "Нуар" }));
    expect(screen.getByRole("radio", { name: "Нуар" })).toHaveAttribute("aria-checked", "true");
    fireEvent.change(slider("Сила фильтра"), { target: { value: "40" } });
    expect(screen.getByText("40%")).toBeInTheDocument();

    const compare = screen.getByRole("button", { name: "До / после" });
    fireEvent.pointerDown(compare);
    expect(screen.getByText("Исходник")).toBeInTheDocument();
    fireEvent.pointerUp(compare);
    expect(screen.queryByText("Исходник")).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: "\\" });
    expect(screen.getByText("Исходник")).toBeInTheDocument();
    fireEvent.keyUp(window, { key: "\\" });
    expect(screen.queryByText("Исходник")).not.toBeInTheDocument();
    expect(canvas.callsGl.some((call) => call.name === "drawArrays")).toBe(true);
  });

  it("меняет настройки, тонирование и отменяет правки", async () => {
    const { user } = await openPhoto();
    await user.click(screen.getByRole("radio", { name: "Настройки" }));
    fireEvent.change(slider("Экспозиция"), { target: { value: "30" } });
    expect(screen.getByText("+30")).toBeInTheDocument();
    fireEvent.doubleClick(slider("Экспозиция"));
    expect(screen.queryByText("+30")).not.toBeInTheDocument();

    const shadows = screen.getByRole("radiogroup", { name: "Оттенок: тени" });
    await user.click(within(shadows).getByRole("radio", { name: "Синий" }));
    expect(within(shadows).getByRole("radio", { name: "Синий" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    const highlights = screen.getByRole("radiogroup", { name: "Оттенок: светлые" });
    await user.click(within(highlights).getByRole("radio", { name: "Жёлтый" }));
    await user.click(within(highlights).getByRole("radio", { name: "Красный" }));

    await user.click(screen.getByRole("button", { name: "Отменить (Ctrl+Z)" }));
    await user.click(screen.getByRole("button", { name: "Повторить (Ctrl+Y)" }));
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "y", ctrlKey: true });
    // Сочетание в текстовом поле редактору не достаётся
    const text = document.createElement("input");
    document.body.append(text);
    fireEvent.keyDown(text, { key: "z", ctrlKey: true });
    text.remove();

    await user.click(screen.getByRole("button", { name: "Сбросить всё" }));
    expect(screen.getByRole("button", { name: "Сбросить всё" })).toBeDisabled();
  });

  it("кадрирует: соотношение, повороты, отражения, выравнивание и рамка", async () => {
    const { user } = await openPhoto();
    await user.click(screen.getByRole("radio", { name: "Кадр" }));
    const overlay = screen.getByTestId("crop-overlay");
    vi.spyOn(overlay, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 400, height: 300 }),
    );
    await user.click(screen.getByRole("radio", { name: "1:1" }));
    const frame = screen.getByRole("group", { name: /Рамка обрезки/ });
    expect(frame.style.width).toBe("75%");
    // Стрелки двигают рамку и угол, прочие клавиши не трогают
    const before = frame.style.left;
    fireEvent.keyDown(frame, { key: "ArrowRight", shiftKey: true });
    expect(frame.style.left).not.toBe(before);
    fireEvent.keyDown(frame, { key: "ArrowLeft" });
    fireEvent.keyDown(frame, { key: "a" });
    const width = frame.style.width;
    fireEvent.keyDown(screen.getByRole("button", { name: /Правый нижний угол/ }), {
      key: "ArrowUp",
    });
    expect(frame.style.width).not.toBe(width);

    await user.click(screen.getByRole("radio", { name: "1:1" }));

    fireEvent.pointerDown(frame, { clientX: 200, clientY: 150 });
    fireEvent.pointerMove(overlay, { clientX: 400, clientY: 150 });
    fireEvent.pointerUp(overlay);
    expect(frame.style.left).toBe("25%");
    fireEvent.pointerMove(overlay, { clientX: 0, clientY: 0 });

    fireEvent.pointerDown(screen.getByRole("button", { name: /Левый верхний угол/ }));
    fireEvent.pointerMove(overlay, { clientX: 200, clientY: 150 });
    fireEvent.pointerCancel(overlay);
    expect(frame.style.width).toBe("37.5%");

    // Без размера рамки точка считается от угла
    vi.mocked(overlay.getBoundingClientRect).mockReturnValue(
      DOMRect.fromRect({ width: 0, height: 0 }),
    );
    fireEvent.pointerDown(screen.getByRole("button", { name: /Правый нижний угол/ }));
    fireEvent.pointerMove(overlay, { clientX: 10, clientY: 10 });
    fireEvent.pointerUp(overlay);

    await user.click(screen.getByRole("button", { name: "Повернуть вправо" }));
    await user.click(screen.getByRole("button", { name: "Повернуть влево" }));
    await user.click(screen.getByRole("button", { name: "Отразить по горизонтали" }));
    expect(screen.getByRole("button", { name: "Отразить по горизонтали" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Отразить по вертикали" }));
    fireEvent.change(slider("Выравнивание"), { target: { value: "10.5" } });
    expect(screen.getByText("+10.5°")).toBeInTheDocument();
    fireEvent.change(slider("Выравнивание"), { target: { value: "-3" } });
    expect(screen.getByText("-3°")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Сбросить кадрирование" }));
    expect(screen.getByText("0°")).toBeInTheDocument();
  });

  it("сохраняет, копирует и отправляет в пометки", async () => {
    const write = vi.fn(async () => undefined);
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(readonly items: Record<string, Blob>) {}
      },
    );
    const { user, router } = await openPhoto("Горы.jpg");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });

    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText("Файл скачан: Горы — обработано.jpg")).toBeInTheDocument();
    expect(downloads).toEqual(["Горы — обработано.jpg"]);

    await user.click(screen.getByRole("radio", { name: "PNG" }));
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    await waitFor(() => expect(downloads).toContain("Горы — обработано.png"));

    await user.click(screen.getByRole("button", { name: "Копировать" }));
    expect(await screen.findByText("Фото скопировано в буфер")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "c", ctrlKey: true });
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));

    write.mockRejectedValueOnce(new Error("denied"));
    await user.click(screen.getByRole("button", { name: "Копировать" }));
    expect(await screen.findByText(/запретил доступ/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Открыть в редакторе пометок" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/media/screenshot"));
  });

  it("сообщает об ошибке пометок и закрывает фото", async () => {
    const { user } = await openPhoto();
    canvas.disableWebGl();
    await user.click(screen.getByRole("button", { name: "Открыть в редакторе пометок" }));
    expect(await screen.findByText(/WebGL/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Закрыть фото" }));
    expect(
      await screen.findByRole("heading", { name: "Сделай фото красивым" }),
    ).toBeInTheDocument();
  });

  it("предупреждает, если WebGL недоступен", async () => {
    canvas.disableWebGl();
    await openPhoto();
    expect(await screen.findByRole("alert")).toHaveTextContent(/WebGL/);
  });

  it("открывает фото, переданное из другого инструмента", async () => {
    const { handOff } = await import("../handoff");
    handOff("photo", imageFile());
    renderApp("/media/photo");
    expect(await screen.findByRole("radiogroup", { name: "Фильтры" })).toBeInTheDocument();
  });
});
