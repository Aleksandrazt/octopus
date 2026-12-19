import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  FakeRecorder,
  FakeStream,
  FakeTrack,
  installCanvasStub,
  installMediaStubs,
  stubImageDecoding,
  stubVideoPlayback,
} from "@/test/media";
import { renderApp } from "@/test/renderApp";

import { trimRecording } from "./trim";

vi.mock("./trim", () => ({ trimRecording: vi.fn() }));

let media: ReturnType<typeof installMediaStubs>;
let downloads: string[];
let now: number;
const times = new WeakMap<HTMLMediaElement, number>();

beforeEach(() => {
  media = installMediaStubs();
  installCanvasStub();
  stubVideoPlayback();
  stubImageDecoding();
  now = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  downloads = [];
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: () => "blob:rec" });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => undefined });
  Object.defineProperty(HTMLMediaElement.prototype, "currentTime", {
    configurable: true,
    get(this: HTMLMediaElement) {
      return times.get(this) ?? 0;
    },
    set(this: HTMLMediaElement, value: number) {
      times.set(this, value);
    },
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.download);
  });
  vi.mocked(trimRecording).mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Reflect.deleteProperty(HTMLCanvasElement.prototype, "captureStream");
});

/** Открыть запись экрана и выключить отсчёт, чтобы запись начиналась сразу */
async function openRecorder(countdown = false) {
  const view = renderApp("/media/recorder");
  const start = await screen.findByRole("button", { name: "Начать запись" });
  if (!countdown) {
    fireEvent.click(screen.getByRole("checkbox", { name: /Отсчёт/ }));
  }
  return { ...view, start };
}

async function record(seconds = 10) {
  const view = await openRecorder();
  fireEvent.click(view.start);
  await screen.findByRole("timer", { name: "Длительность записи" });
  now += seconds * 1000;
  fireEvent.click(screen.getByRole("button", { name: "Остановить" }));
  await screen.findByRole("heading", { name: "Запись готова" });
  return view;
}

describe("запись экрана", () => {
  it("записывает с паузой и показывает результат", async () => {
    const { start } = await openRecorder();
    fireEvent.click(screen.getByRole("radio", { name: /Окно/ }));
    fireEvent.click(screen.getByRole("radio", { name: "60 к/с" }));
    fireEvent.click(start);

    expect(await screen.findByText("Идёт запись")).toBeInTheDocument();
    expect(media.getDisplayMedia).toHaveBeenCalled();
    expect(document.title).toMatch(/🔴 0:00 — запись/);
    now += 5000;
    fireEvent.click(screen.getByRole("button", { name: "Пауза" }));
    expect(screen.getByText("Пауза")).toBeInTheDocument();
    expect(document.title).toMatch(/⏸ 0:05/);
    now += 60_000;
    fireEvent.click(screen.getByRole("button", { name: "Продолжить" }));
    now += 2000;
    fireEvent.click(screen.getByRole("button", { name: "Остановить" }));

    expect(await screen.findByRole("heading", { name: "Запись готова" })).toBeInTheDocument();
    expect(screen.getByText(/0:07 · 1280 × 720 · MP4/)).toBeInTheDocument();
    expect(document.title).not.toMatch(/запись/);
    const recorder = FakeRecorder.instances[0];
    expect(recorder?.options.videoBitsPerSecond).toBeGreaterThan(0);
    expect(JSON.parse(localStorage.getItem("media.recorder.settings") ?? "{}")).toMatchObject({
      surface: "window",
      frameRate: 60,
      countdown: false,
    });
  });

  it("записывает микрофон и приглушает его", async () => {
    const { start } = await openRecorder();
    fireEvent.click(screen.getByRole("switch", { name: /Микрофон/ }));
    const select = await screen.findByRole("combobox", { name: "Микрофон" });
    await screen.findByRole("option", { name: "USB-микрофон" });
    fireEvent.change(select, { target: { value: "usb-mic" } });
    fireEvent.click(screen.getByRole("switch", { name: /Звук компьютера/ }));
    fireEvent.click(start);

    fireEvent.click(await screen.findByRole("button", { name: "Выключить микрофон" }));
    expect(screen.getByRole("button", { name: "Включить микрофон" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(media.getUserMedia).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Отменить" }));
    expect(await screen.findByRole("button", { name: "Начать запись" })).toBeInTheDocument();
  });

  it("сообщает, что нет доступа к микрофону", async () => {
    media.getUserMedia.mockRejectedValueOnce(new Error("denied"));
    const { start } = await openRecorder();
    fireEvent.click(screen.getByRole("switch", { name: /Микрофон/ }));
    fireEvent.click(start);
    expect(await screen.findByText(/Нет доступа к микрофону/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Начать запись" })).toBeEnabled();
  });

  it("молча возвращается, если окно выбора закрыли", async () => {
    media.getDisplayMedia.mockRejectedValueOnce(new DOMException("no", "NotAllowedError"));
    const { start } = await openRecorder();
    fireEvent.click(start);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Начать запись" })).toBeEnabled(),
    );
    expect(screen.queryByText(/Не удалось/)).not.toBeInTheDocument();
  });

  it("предупреждает, что звук компьютера не пришёл, и останавливается по закрытию доступа", async () => {
    media.getDisplayMedia.mockResolvedValueOnce(
      new FakeStream([media.screenVideo]) as unknown as MediaStream,
    );
    const { start } = await openRecorder();
    fireEvent.click(start);
    expect(await screen.findByText(/Звук компьютера не пришёл/)).toBeInTheDocument();
    await screen.findByText("Идёт запись");
    act(() => media.screenVideo.end());
    expect(await screen.findByRole("heading", { name: "Запись готова" })).toBeInTheDocument();
  });

  it("сообщает, что экран не отдал видео", async () => {
    media.getDisplayMedia.mockResolvedValueOnce(new FakeStream([]) as unknown as MediaStream);
    const { start } = await openRecorder();
    fireEvent.click(start);
    expect(await screen.findByText(/не отдал видео/)).toBeInTheDocument();
  });

  it("пишет в другом формате, если нужный не поддерживается, и сообщает, если никакой", async () => {
    FakeRecorder.supported = (type) => type.startsWith("video/webm");
    const { start } = await openRecorder();
    fireEvent.click(start);
    expect(await screen.findByText(/запись будет в WEBM/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Остановить" }));
    await screen.findByRole("heading", { name: "Запись готова" });
    fireEvent.click(screen.getByRole("button", { name: /Новая запись/ }));

    FakeRecorder.supported = () => false;
    media.getDisplayMedia.mockResolvedValueOnce(
      new FakeStream([
        new FakeTrack("video", { width: 1280, height: 720 }),
      ]) as unknown as MediaStream,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Начать запись" }));
    expect(await screen.findByText("Браузер не умеет записывать видео")).toBeInTheDocument();
  });

  it("отменяет запись во время отсчёта", async () => {
    const { start } = await openRecorder(true);
    // Отсчёт идёт по поддельным часам, чтобы тест не ждал три настоящие секунды
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(start);
    expect(await screen.findByText(/Запись начнётся через 3/)).toBeInTheDocument();
    expect(document.title).toMatch(/⏳ 3/);
    fireEvent.click(screen.getByRole("button", { name: "Отменить" }));
    expect(screen.getByRole("button", { name: "Начать запись" })).toBeInTheDocument();
    // Отсчёт доходит до конца и видит, что запись отменили
    await vi.advanceTimersByTimeAsync(3100);
    expect(FakeRecorder.instances).toHaveLength(0);
  });

  it("записывает выделенную область и отменяет выбор Esc", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 640, height: 360 }),
    );
    Object.defineProperty(HTMLCanvasElement.prototype, "captureStream", {
      configurable: true,
      value: () => new FakeStream([new FakeTrack("video")]),
    });
    const { start } = await openRecorder();
    fireEvent.click(screen.getByRole("switch", { name: /Выделить область/ }));
    fireEvent.click(start);

    await screen.findByRole("dialog", { name: "Выбор области" });
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Начать запись" })).toBeEnabled(),
    );

    media.getDisplayMedia.mockResolvedValueOnce(
      new FakeStream([
        new FakeTrack("video", { width: 1280, height: 720 }),
      ]) as unknown as MediaStream,
    );
    fireEvent.click(screen.getByRole("button", { name: "Начать запись" }));
    const frame = await screen.findByLabelText("Застывший кадр экрана");
    fireEvent.pointerDown(frame, { clientX: 10, clientY: 10, button: 0, detail: 1 });
    fireEvent.pointerMove(frame, { clientX: 210, clientY: 110 });
    fireEvent.pointerUp(frame);
    await screen.findByText("Идёт запись");
    fireEvent.click(screen.getByRole("button", { name: "Остановить" }));
    expect(await screen.findByText(/400 × 200/)).toBeInTheDocument();
  });

  it("записывает весь кадр, если в выборе области нажали Enter", async () => {
    const { start } = await openRecorder();
    fireEvent.click(screen.getByRole("switch", { name: /Выделить область/ }));
    fireEvent.click(start);
    await screen.findByRole("dialog", { name: "Выбор области" });
    fireEvent.keyDown(window, { key: "Enter" });
    await screen.findByText("Идёт запись");
    fireEvent.click(screen.getByRole("button", { name: "Остановить" }));
    expect(await screen.findByText(/1280 × 720/)).toBeInTheDocument();
  });

  it("на телефоне без захвата экрана объясняет причину вместо кнопки записи", async () => {
    vi.stubGlobal("navigator", { mediaDevices: {} });
    renderApp("/media/recorder");
    const notice = (await screen.findByText("Запись экрана недоступна")).closest("[role=status]");
    expect(notice).toHaveTextContent(/не умеет снимать экран — так бывает на телефоне/);
    expect(screen.queryByRole("button", { name: "Начать запись" })).not.toBeInTheDocument();
  });
});

describe("готовая запись", () => {
  it("сохраняет без обрезки и начинает новую", async () => {
    await record();
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(downloads[0]).toMatch(/^Запись экрана .*\.mp4$/));
    expect(trimRecording).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Новая запись/ }));
    expect(await screen.findByRole("button", { name: "Начать запись" })).toBeInTheDocument();
  });

  it("обрезает отрезок, показывает ход и держит просмотр в отрезке", async () => {
    let finish: (blob: Blob) => void = () => undefined;
    vi.mocked(trimRecording).mockImplementation((_blob, _start, _end, _type, onProgress) => {
      onProgress(0.5);
      return new Promise((resolve) => (finish = resolve));
    });
    await record();
    fireEvent.change(screen.getByLabelText("Начало"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Конец"), { target: { value: "1" } });
    expect(screen.getByText(/2,0 с — 2,1 с/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Конец"), { target: { value: "6" } });
    expect(screen.getByText(/При сохранении отрезок перезапишется/)).toBeInTheDocument();

    const video = screen.getByLabelText<HTMLVideoElement>("Просмотр записи");
    video.currentTime = 7;
    fireEvent.timeUpdate(video);
    expect(video.currentTime).toBe(2);

    fireEvent.click(screen.getByRole("button", { name: "Обрезать и сохранить" }));
    expect(await screen.findByRole("progressbar", { name: "Обрезка" })).toHaveAttribute(
      "aria-valuenow",
      "50",
    );
    expect(trimRecording).toHaveBeenCalledWith(
      expect.any(Blob),
      2,
      6,
      expect.stringContaining("video/mp4"),
      expect.any(Function),
      expect.any(AbortSignal),
    );
    act(() => finish(new Blob(["cut"])));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("отменяет обрезку и сообщает об ошибке", async () => {
    vi.mocked(trimRecording).mockImplementation(
      (_blob, _start, _end, _type, _progress, signal) =>
        new Promise((_resolve, reject) =>
          signal?.addEventListener("abort", () => reject(new DOMException("stop", "AbortError"))),
        ),
    );
    await record();
    fireEvent.change(screen.getByLabelText("Начало"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Обрезать и сохранить" }));
    await screen.findByRole("progressbar");
    fireEvent.click(screen.getByRole("button", { name: "Отменить" }));
    await waitFor(() => expect(screen.queryByRole("progressbar")).not.toBeInTheDocument());
    expect(downloads).toHaveLength(0);

    vi.mocked(trimRecording).mockRejectedValueOnce(new Error("Не удалось прочитать запись"));
    fireEvent.click(screen.getByRole("button", { name: "Обрезать и сохранить" }));
    expect(await screen.findByText("Не удалось прочитать запись")).toBeInTheDocument();
  });

  it("узнаёт длительность WebM и отправляет кадр в скриншоты", async () => {
    const { router } = await record();
    const video = screen.getByLabelText<HTMLVideoElement>("Просмотр записи");
    Object.defineProperty(video, "duration", { configurable: true, value: Infinity });
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(Number.MAX_SAFE_INTEGER);
    fireEvent.timeUpdate(video);
    expect(video.currentTime).toBe(0);
    Object.defineProperty(video, "duration", { configurable: true, value: 10 });
    fireEvent.loadedMetadata(video);

    fireEvent.click(screen.getByRole("button", { name: /Кадр в скриншот/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/media/screenshot"));
  });

  it("не снимает кадр, пока видео не загрузилось", async () => {
    const { router } = await record();
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", {
      configurable: true,
      get: () => 0,
    });
    fireEvent.click(screen.getByRole("button", { name: /Кадр в скриншот/ }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(router.state.location.pathname).toBe("/media/recorder");
  });
});
