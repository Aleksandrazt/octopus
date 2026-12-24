import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  FakeStream,
  FakeTrack,
  imageFile,
  installCanvasStub,
  stubImageDecoding,
  stubVideoPlayback,
  type CanvasStub,
} from "@/test/media";
import { renderApp } from "@/test/renderApp";

import { saveFolder } from "../output";

/** Свойства navigator и URL, которых нет в jsdom; после теста убираются */
const defined: Array<[object, string]> = [];

function define(target: object, key: string, value: unknown) {
  Object.defineProperty(target, key, { configurable: true, writable: true, value });
  defined.push([target, key]);
}

let stub: CanvasStub;

beforeEach(() => {
  stub = installCanvasStub();
  stubImageDecoding();
});

afterEach(async () => {
  defined.splice(0).forEach(([target, key]) => Reflect.deleteProperty(target, key));
  await saveFolder.forget();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function pasteImage(file = imageFile()) {
  fireEvent.paste(document, { clipboardData: { files: [file], items: [], types: ["Files"] } });
}

async function openEditor() {
  const view = renderApp("/media/screenshot");
  await screen.findByRole("heading", { name: "Новый снимок" });
  pasteImage();
  const canvas = await screen.findByLabelText("Скриншот с пометками");
  return { ...view, canvas };
}

/** Вызовы холста с последней перерисовки снимка */
function lastRender() {
  const start = stub.calls2d.findLastIndex((call) => call.name === "clearRect");
  return stub.calls2d.slice(start);
}

const drawn = (name: string) => lastRender().filter((call) => call.name === name);

function drag(canvas: HTMLElement, from: [number, number], to: [number, number], shiftKey = false) {
  fireEvent.pointerDown(canvas, { button: 0, clientX: from[0], clientY: from[1], pointerId: 1 });
  fireEvent.pointerMove(canvas, { clientX: (from[0] + to[0]) / 2, clientY: to[1], shiftKey });
  fireEvent.pointerMove(canvas, { clientX: to[0], clientY: to[1], shiftKey });
  fireEvent.pointerUp(canvas);
}

function click(canvas: HTMLElement, x: number, y: number) {
  fireEvent.pointerDown(canvas, { button: 0, clientX: x, clientY: y });
  fireEvent.pointerUp(canvas);
}

const key = (value: string, options: Partial<KeyboardEventInit> = {}) =>
  fireEvent.keyDown(window, { key: value, ...options });

function stubDownloads() {
  const clicks: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicks.push(this.download);
  });
  define(
    URL,
    "createObjectURL",
    vi.fn(() => "blob:x"),
  );
  define(URL, "revokeObjectURL", vi.fn());
  return clicks;
}

describe("редактор скриншота", () => {
  it("рисует стрелку, отменяет и повторяет её", async () => {
    const { canvas } = await openEditor();
    drag(canvas, [10, 10], [200, 100]);
    expect(drawn("fill").length).toBeGreaterThan(0);
    const undo = screen.getByRole("button", { name: "Отменить (Ctrl+Z)" });
    fireEvent.click(undo);
    expect(drawn("fill")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Повторить (Ctrl+Y)" }));
    expect(drawn("fill").length).toBeGreaterThan(0);
    key("z", { ctrlKey: true });
    expect(drawn("fill")).toHaveLength(0);
    key("z", { ctrlKey: true, shiftKey: true });
    expect(drawn("fill").length).toBeGreaterThan(0);
    key("z", { ctrlKey: true });
    key("y", { ctrlKey: true });
    expect(drawn("fill").length).toBeGreaterThan(0);
  });

  it("правой кнопкой и случайным щелчком не рисует", async () => {
    const { canvas } = await openEditor();
    fireEvent.pointerDown(canvas, { button: 2, clientX: 5, clientY: 5 });
    fireEvent.pointerMove(canvas, { clientX: 50, clientY: 50 });
    fireEvent.pointerUp(canvas);
    click(canvas, 20, 20);
    expect(screen.getByRole("button", { name: "Отменить (Ctrl+Z)" })).toBeDisabled();
    expect(fireEvent.mouseDown(canvas)).toBe(false);
  });

  it("выбирает инструменты клавишами и рисует все виды пометок", async () => {
    const { canvas } = await openEditor();
    for (const tool of ["r", "o", "l", "h", "b"]) {
      key(tool);
      drag(canvas, [20, 20], [120, 90], true);
    }
    key("p");
    drag(canvas, [10, 200], [100, 250]);
    key("m");
    drag(canvas, [10, 260], [100, 280]);
    expect(screen.getByRole("button", { name: "Маркер (M)" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(drawn("ellipse")).toHaveLength(1);
    expect(drawn("roundRect")).toHaveLength(1);
    expect(drawn("quadraticCurveTo").length).toBeGreaterThan(0);
    // Сочетания с Alt и неизвестные клавиши ничего не выбирают
    key("v", { altKey: true });
    key("q");
    expect(screen.getByRole("button", { name: "Маркер (M)" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("ставит номера шагов по порядку", async () => {
    const { canvas } = await openEditor();
    fireEvent.click(screen.getByRole("button", { name: "Номер шага (N)" }));
    click(canvas, 50, 50);
    click(canvas, 150, 50);
    const numbers = drawn("fillText").map((call) => call.args[0]);
    expect(numbers).toEqual(["1", "2"]);
  });

  it("пишет подпись, правит её и удаляет пустую", async () => {
    const { canvas } = await openEditor();
    key("t");
    click(canvas, 40, 40);
    const field = screen.getByRole("textbox", { name: "Текст подписи" });
    fireEvent.change(field, { target: { value: "Нажми\nсюда  " } });
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(field, { key: "a" });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(drawn("fillText").map((call) => call.args[0])).toEqual(["Нажми", "сюда"]);

    // Щелчок по подписи текстом открывает её на правку
    click(canvas, 45, 45);
    const editing = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Текст подписи" });
    expect(editing.value).toBe("Нажми\nсюда");
    fireEvent.change(editing, { target: { value: "Готово" } });
    fireEvent.blur(editing);
    expect(drawn("fillText").map((call) => call.args[0])).toEqual(["Готово"]);

    // Двойной щелчок инструментом выбора тоже открывает правку; пустая подпись удаляется
    key("v");
    click(canvas, 45, 45);
    fireEvent.doubleClick(canvas, { clientX: 45, clientY: 45 });
    fireEvent.change(screen.getByRole("textbox", { name: "Текст подписи" }), {
      target: { value: "" },
    });
    key("a");
    expect(drawn("fillText")).toHaveLength(0);
  });

  it("Esc закрывает подпись без сохранения, щелчок мимо сохраняет", async () => {
    const { canvas } = await openEditor();
    key("t");
    click(canvas, 40, 40);
    const field = screen.getByRole("textbox", { name: "Текст подписи" });
    fireEvent.change(field, { target: { value: "черновик" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Текст подписи" })).not.toBeInTheDocument();
    expect(drawn("fillText")).toHaveLength(0);

    click(canvas, 40, 40);
    fireEvent.change(screen.getByRole("textbox", { name: "Текст подписи" }), {
      target: { value: "первая" },
    });
    click(canvas, 200, 200);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Текст подписи" }), { key: "Escape" });
    expect(drawn("fillText").map((call) => call.args[0])).toEqual(["первая"]);
  });

  it("выбирает, двигает, перекрашивает и удаляет пометку", async () => {
    const { canvas } = await openEditor();
    key("r");
    drag(canvas, [20, 20], [100, 100]);
    key("v");
    click(canvas, 250, 250);
    expect(screen.getByRole("button", { name: "Удалить выбранное (Delete)" })).toBeDisabled();
    drag(canvas, [20, 50], [60, 90]);
    expect(
      lastRender()
        .filter((call) => call.name === "roundRect")[0]
        ?.args.slice(0, 2),
    ).toEqual([60, 60]);
    // Рамка выделения рисуется пунктиром
    expect(drawn("setLineDash")).toHaveLength(1);

    fireEvent.click(screen.getByRole("radio", { name: "Синий" }));
    fireEvent.click(screen.getByRole("radio", { name: "Толстая" }));
    expect(screen.getByRole("radio", { name: "Синий" })).toHaveAttribute("aria-checked", "true");
    key("Delete");
    expect(drawn("roundRect")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Отменить (Ctrl+Z)" }));
    click(canvas, 100, 60);
    fireEvent.click(screen.getByRole("button", { name: "Удалить выбранное (Delete)" }));
    key("Backspace");
    expect(drawn("roundRect")).toHaveLength(0);
  });

  it("обрезает снимок по рамке и сбрасывает обрезку", async () => {
    const { canvas } = await openEditor();
    key("c");
    expect(screen.getByText(/Протяни рамку и нажми Enter/)).toBeInTheDocument();
    drag(canvas, [50, 40], [250, 140]);
    expect(screen.getByText(/200 × 100/)).toBeInTheDocument();
    key("Enter");
    expect(lastRender().find((call) => call.name === "translate")?.args).toEqual([-50, -40]);
    expect(canvas).toHaveProperty("width", 200);

    // Снова в обрезку: видна вся картинка; маленькая рамка обрезку снимает
    key("c");
    expect(canvas).toHaveProperty("width", 400);
    drag(canvas, [10, 10], [12, 12]);
    fireEvent.click(screen.getByRole("button", { name: "Обрезать" }));
    expect(canvas).toHaveProperty("width", 400);
  });

  it("копирует и сохраняет снимок сочетаниями клавиш", async () => {
    await openEditor();
    const write = vi.fn(async () => undefined);
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(readonly items: Record<string, Blob>) {}
      },
    );
    define(navigator, "clipboard", { write });
    key("c", { ctrlKey: true });
    expect(await screen.findByText("Скриншот скопирован в буфер")).toBeInTheDocument();

    const clicks = stubDownloads();
    key("s", { ctrlKey: true });
    expect(await screen.findByText(/Файл скачан: Скриншот .*\.png/)).toBeInTheDocument();
    expect(clicks).toHaveLength(1);
  });

  it("сообщает, если копирование не удалось, и не перехватывает копирование текста", async () => {
    await openEditor();
    vi.stubGlobal("ClipboardItem", undefined);
    fireEvent.click(screen.getByRole("button", { name: /Копировать/ }));
    expect(await screen.findByText(/не умеет копировать картинки/)).toBeInTheDocument();

    vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "текст" } as Selection);
    const event = new KeyboardEvent("keydown", { key: "c", ctrlKey: true, cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it("сохраняет кнопкой и не ловит клавиши в полях ввода", async () => {
    await openEditor();
    const clicks = stubDownloads();
    fireEvent.click(screen.getByRole("button", { name: /Сохранить/ }));
    expect(await screen.findByText(/Файл скачан/)).toBeInTheDocument();
    expect(clicks).toHaveLength(1);

    const input = document.createElement("input");
    document.body.append(input);
    fireEvent.keyDown(input, { key: "r" });
    expect(screen.getByRole("button", { name: "Стрелка (A)" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    input.remove();
  });

  it("открывает результат в фоторедакторе", async () => {
    const { router } = await openEditor();
    fireEvent.click(screen.getByRole("button", { name: "Открыть в фоторедакторе" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/media/photo"));
  });

  it("закрывает снимок и возвращается к выбору", async () => {
    await openEditor();
    fireEvent.click(screen.getByRole("button", { name: "Закрыть снимок" }));
    expect(await screen.findByRole("heading", { name: "Новый снимок" })).toBeInTheDocument();
  });
});

describe("новый снимок", () => {
  function stubScreen(implementation?: () => Promise<unknown>) {
    stubVideoPlayback({ width: 800, height: 600 });
    const getDisplayMedia = vi.fn(
      implementation ??
        (async () => new FakeStream([new FakeTrack("video")]) as unknown as MediaStream),
    );
    define(navigator, "mediaDevices", { getDisplayMedia });
    return getDisplayMedia;
  }

  it("снимает окно сразу и открывает редактор", async () => {
    const getDisplayMedia = stubScreen();
    renderApp("/media/screenshot");
    fireEvent.click(await screen.findByRole("button", { name: /Окно/ }));
    expect(await screen.findByLabelText("Скриншот с пометками")).toBeInTheDocument();
    expect(getDisplayMedia).toHaveBeenCalledWith(
      expect.objectContaining({ video: expect.objectContaining({ displaySurface: "window" }) }),
    );
  });

  it("снимает область: выделение на застывшем кадре", async () => {
    stubScreen();
    renderApp("/media/screenshot");
    fireEvent.click(await screen.findByRole("radio", { name: "сразу" }));
    fireEvent.click(screen.getByRole("button", { name: /Область/ }));
    await screen.findByRole("dialog", { name: "Выбор области" });
    key("Escape");
    expect(screen.queryByRole("dialog", { name: "Выбор области" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Область/ }));
    const frame = await screen.findByLabelText("Застывший кадр экрана");
    vi.spyOn(frame, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 800,
      height: 600,
    } as DOMRect);
    fireEvent.pointerDown(frame, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(frame, { clientX: 110, clientY: 60 });
    fireEvent.pointerUp(frame);
    const canvas = await screen.findByLabelText("Скриншот с пометками");
    expect(canvas).toHaveProperty("width", 100);

    fireEvent.click(screen.getByRole("button", { name: "Закрыть снимок" }));
    fireEvent.click(await screen.findByRole("button", { name: /Область/ }));
    await screen.findByRole("dialog", { name: "Выбор области" });
    key("Enter");
    expect(await screen.findByLabelText("Скриншот с пометками")).toHaveProperty("width", 800);
  });

  it("весь экран снимает после отсчёта и сообщает о готовности в заголовке", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stubScreen();
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    document.title = "Осьминог";
    renderApp("/media/screenshot");
    fireEvent.click(await screen.findByRole("button", { name: /Весь экран/ }));
    const status = await screen.findByRole("status");
    expect(within(status).getByText("3")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(await screen.findByLabelText("Скриншот с пометками")).toBeInTheDocument();
    expect(document.title).toBe("📸 Снимок готов");
    window.dispatchEvent(new Event("focus"));
    expect(document.title).toBe("Осьминог");
  });

  it("отмену выбора экрана не показывает как ошибку, а сбой показывает", async () => {
    stubScreen(async () => {
      throw new DOMException("no", "NotAllowedError");
    });
    renderApp("/media/screenshot");
    fireEvent.click(await screen.findByRole("button", { name: /Окно/ }));
    await waitFor(() => expect(navigator.mediaDevices.getDisplayMedia).toHaveBeenCalled());
    expect(screen.getByRole("heading", { name: "Новый снимок" })).toBeInTheDocument();

    stubScreen(async () => {
      throw new Error("device");
    });
    fireEvent.click(screen.getByRole("button", { name: /Окно/ }));
    expect(await screen.findByText("Не удалось получить доступ к экрану")).toBeInTheDocument();
  });

  const pressHotkey = (target: Element | Window = window) =>
    fireEvent.keyDown(target, { key: "ы", code: "KeyS", altKey: true });

  it("Alt+S из другого раздела один раз просит выбрать экран", async () => {
    const getDisplayMedia = stubScreen(() => new Promise(() => undefined));
    const { router } = renderApp("/center/logs");
    await screen.findByRole("navigation", { name: "Вкладки командного центра" });
    pressHotkey();
    await screen.findByRole("heading", { name: "Новый снимок" });
    await waitFor(() => expect(getDisplayMedia).toHaveBeenCalledTimes(1));
    expect(router.state.location.pathname).toBe("/media/screenshot");
    expect(router.state.location.state).toBeNull();
    pressHotkey();
    await waitFor(() => expect(router.state.location.state).toBeNull());
    expect(getDisplayMedia).toHaveBeenCalledTimes(1);
  });

  it("Alt+S не мешает набирать текст и не прерывает запись экрана", async () => {
    const getDisplayMedia = stubScreen();
    const { router } = renderApp("/media/recorder");
    await screen.findByRole("navigation", { name: "Инструменты" });
    pressHotkey();
    expect(router.state.location.pathname).toBe("/media/recorder");

    await act(() => router.navigate("/center/logs?service=telegram"));
    pressHotkey(await screen.findByLabelText("Сообщение в бота"));
    expect(router.state.location.pathname).toBe("/center/logs");
    expect(getDisplayMedia).not.toHaveBeenCalled();
  });

  it("Alt+S не стирает пометки на открытом снимке", async () => {
    const getDisplayMedia = stubScreen();
    await openEditor();
    pressHotkey();
    expect(await screen.findByText(/Сначала закрой текущий снимок/)).toBeInTheDocument();
    expect(screen.getByLabelText("Скриншот с пометками")).toBeInTheDocument();
    expect(getDisplayMedia).not.toHaveBeenCalled();
  });

  it("пока открыто окно выбора, снимать заново нельзя", async () => {
    stubScreen(() => new Promise(() => undefined));
    renderApp("/media/screenshot");
    fireEvent.click(await screen.findByRole("button", { name: /Окно/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Весь экран/ })).toBeDisabled());
  });

  it("без поддержки захвата прячет съёмку экрана с пояснением и оставляет вставку", async () => {
    renderApp("/media/screenshot");
    const notice = (await screen.findByText("Снимок экрана недоступен")).closest("[role=status]");
    expect(notice).toHaveTextContent(/так бывает на телефоне/);
    expect(screen.queryByRole("button", { name: /Окно/ })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("radiogroup", { name: "Пауза перед снимком" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Из буфера/ })).toBeInTheDocument();
  });

  it("вставляет снимок из буфера кнопкой", async () => {
    const read = vi.fn(async () => [] as unknown[]);
    renderApp("/media/screenshot");
    define(navigator, "clipboard", { read });
    fireEvent.click(await screen.findByRole("button", { name: "Из буфера" }));
    expect(await screen.findByText(/В буфере нет картинки/)).toBeInTheDocument();

    read.mockResolvedValue([{ types: ["image/png"], getType: async () => imageFile() }]);
    fireEvent.click(screen.getByRole("button", { name: "Из буфера" }));
    expect(await screen.findByLabelText("Скриншот с пометками")).toBeInTheDocument();
  });

  it("открывает файл с диска и сообщает о нераспознанной картинке", async () => {
    vi.mocked(createImageBitmap).mockRejectedValueOnce(new Error("bad"));
    renderApp("/media/screenshot");
    const input = await screen.findByLabelText<HTMLInputElement>("Открыть файл");
    fireEvent.change(input, { target: { files: [imageFile()] } });
    expect(await screen.findByText(/формат не поддерживается/)).toBeInTheDocument();
    fireEvent.change(input, {
      target: { files: [new File(["x"], "a.txt", { type: "text/plain" })] },
    });
    expect(await screen.findByText(/Не картинки/)).toBeInTheDocument();
    fireEvent.change(input, { target: { files: [imageFile()] } });
    expect(await screen.findByLabelText("Скриншот с пометками")).toBeInTheDocument();
  });

  it("запоминает настройку наблюдения за буфером", async () => {
    renderApp("/media/screenshot");
    const checkbox = await screen.findByRole("checkbox", { name: /Открывать новый снимок/ });
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(localStorage.getItem("media.screenshot.clipboard-watch")).toBe("true");
  });
});

describe("раздел «Фото и видео»", () => {
  it("переключает инструменты вкладками", async () => {
    const { router } = renderApp("/media");
    expect(await screen.findByRole("heading", { name: "Новый снимок" })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Инструменты" });
    fireEvent.click(within(nav).getByRole("link", { name: /Запись экрана/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/media/recorder"));
    fireEvent.click(within(nav).getByRole("link", { name: /Фоторедактор/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/media/photo"));
  });

  it("неизвестный инструмент открывает скриншоты", async () => {
    renderApp("/media/unknown");
    expect(await screen.findByRole("heading", { name: "Новый снимок" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Папка для сохранения/ })).not.toBeInTheDocument();
  });

  it("выбирает папку для сохранения и возвращается к загрузкам", async () => {
    const picker = vi.fn(async () => ({ name: "Снимки" }));
    vi.stubGlobal("showDirectoryPicker", picker);
    renderApp("/media");
    fireEvent.click(await screen.findByRole("button", { name: /Папка для сохранения/ }));
    expect(await screen.findByRole("button", { name: /Снимки/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Сохранять в загрузки" }));
    expect(await screen.findByRole("button", { name: /Папка для сохранения/ })).toBeInTheDocument();

    picker.mockRejectedValueOnce(new Error("Нет доступа к диску"));
    fireEvent.click(screen.getByRole("button", { name: /Папка для сохранения/ }));
    expect(await screen.findByText("Нет доступа к диску")).toBeInTheDocument();
  });
});
