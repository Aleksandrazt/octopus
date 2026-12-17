import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fakePicture, imageFile, installCanvasStub, stubImageDecoding } from "@/test/media";

import { Kbd, OpenFileButton, Segmented, Slider, Switch } from "./controls";
import { handOff } from "./handoff";
import { RegionSelector } from "./RegionSelector";
import { useElementWidth } from "./useElementWidth";
import { useHandoffPicture } from "./useHandoffPicture";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function renderSelector(width = 800, height = 600) {
  installCanvasStub();
  vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    width: width / 2,
    height: height / 2,
  } as DOMRect);
  const onSelect = vi.fn();
  const onCancel = vi.fn();
  render(
    <RegionSelector
      picture={fakePicture(width, height)}
      purpose="она откроется"
      onSelect={onSelect}
      onCancel={onCancel}
    />,
  );
  return { onSelect, onCancel, canvas: screen.getByLabelText("Застывший кадр экрана") };
}

describe("выбор области", () => {
  it("переводит рамку в пиксели кадра", () => {
    const { onSelect, canvas } = renderSelector();
    fireEvent.pointerMove(canvas, { clientX: 5, clientY: 5 });
    fireEvent.pointerDown(canvas, { button: 0, clientX: 10.2, clientY: 20 });
    fireEvent.pointerMove(canvas, { clientX: 60, clientY: 50 });
    expect(screen.getByTestId("region-frame")).toHaveTextContent("100 × 60");
    fireEvent.pointerUp(canvas);
    expect(onSelect).toHaveBeenCalledWith({ x: 20, y: 40, width: 100, height: 60 });
  });

  it("случайный щелчок не считается областью, правая кнопка не выделяет", () => {
    const { onSelect, canvas } = renderSelector();
    fireEvent.pointerDown(canvas, { button: 2, clientX: 1, clientY: 1 });
    fireEvent.pointerDown(canvas, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(canvas, { clientX: 11, clientY: 11 });
    fireEvent.pointerUp(canvas);
    fireEvent.pointerLeave(canvas);
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByTestId("region-frame")).not.toBeInTheDocument();
  });

  it("Enter и двойной щелчок берут весь кадр, Esc отменяет", () => {
    const { onSelect, onCancel, canvas } = renderSelector();
    fireEvent.keyDown(window, { key: "Enter" });
    fireEvent.doubleClick(canvas);
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.keyDown(window, { key: "a" });
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onSelect).toHaveBeenLastCalledWith(null);
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("слушает Enter с той же отрисовки, что показала кадр", async () => {
    installCanvasStub();
    const onSelect = vi.fn();
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    // Без act React вставляет кадр в DOM, а обычные эффекты запускает следующей задачей.
    // Enter жмём сразу, как только кадр появился: так же быстро, как его находит findBy
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
    const pressed = new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        if (container.querySelector('[role="dialog"]')) {
          observer.disconnect();
          window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
          resolve();
        }
      });
      observer.observe(container, { childList: true, subtree: true });
    });
    root.render(
      <RegionSelector picture={fakePicture()} purpose="x" onSelect={onSelect} onCancel={vi.fn()} />,
    );
    await pressed;
    root.unmount();
    container.remove();
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  it("без размера на экране считает точку началом кадра", () => {
    installCanvasStub();
    const onSelect = vi.fn();
    render(
      <RegionSelector picture={fakePicture()} purpose="x" onSelect={onSelect} onCancel={vi.fn()} />,
    );
    const canvas = screen.getByLabelText("Застывший кадр экрана");
    fireEvent.pointerDown(canvas, { button: 0, clientX: 50, clientY: 50 });
    fireEvent.pointerUp(canvas);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("переходит в полноэкранный режим и выходит из него", async () => {
    installCanvasStub();
    // Браузер может отказать в полном экране — это не ошибка
    const request = vi.fn(async () => {
      throw new Error("denied");
    });
    const exit = vi.fn(async () => {
      throw new Error("not fullscreen");
    });
    HTMLElement.prototype.requestFullscreen = request;
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      value: document.body,
    });
    document.exitFullscreen = exit;
    const { unmount } = render(
      <RegionSelector picture={fakePicture()} purpose="x" onSelect={vi.fn()} onCancel={vi.fn()} />,
    );
    expect(request).toHaveBeenCalled();
    unmount();
    expect(exit).toHaveBeenCalled();
    Reflect.deleteProperty(HTMLElement.prototype, "requestFullscreen");
    Reflect.deleteProperty(document, "fullscreenElement");
    Reflect.deleteProperty(document, "exitFullscreen");
  });
});

describe("элементы управления", () => {
  it("переключатель вариантов сообщает выбор", async () => {
    const onChange = vi.fn();
    render(
      <Segmented
        label="Формат"
        value="a"
        options={[
          { value: "a", label: "А" },
          { value: "b", label: "Б" },
        ]}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("radio", { name: "А" })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("radio", { name: "Б" }));
    expect(onChange).toHaveBeenCalledWith("b");
  });

  it("выключатель с подсказкой и значком", async () => {
    const onChange = vi.fn();
    render(
      <Switch checked label="Звук" hint="Пояснение" icon={<span>♪</span>} onChange={onChange} />,
    );
    expect(screen.getByText("Пояснение")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch"));
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it("ползунок форматирует значение и сбрасывается двойным щелчком", async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <Slider label="Контраст" value={20} min={-100} max={100} onChange={onChange} />,
    );
    expect(screen.getByText("+20")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Контраст"), { target: { value: "-5" } });
    expect(onChange).toHaveBeenCalledWith(-5);
    await userEvent.dblClick(screen.getByText("Контраст"));
    expect(onChange).toHaveBeenLastCalledWith(0);
    rerender(<Slider label="Зерно" value={0} min={0} max={100} resetTo={0} onChange={onChange} />);
    expect(screen.getByText("0")).toBeInTheDocument();
  });

  it("кнопка выбора файла отдаёт файлы и очищает поле", async () => {
    const onFiles = vi.fn();
    render(
      <>
        <OpenFileButton onFiles={onFiles} />
        <Kbd>Ctrl</Kbd>
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Открыть файл" }));
    const input = screen.getByLabelText<HTMLInputElement>("Открыть файл");
    await userEvent.upload(input, imageFile());
    expect(onFiles).toHaveBeenCalledWith([expect.any(File)]);
    fireEvent.change(input, { target: { files: null } });
    expect(onFiles).toHaveBeenLastCalledWith([]);
    expect(screen.getByText("Ctrl")).toBeInTheDocument();
  });
});

describe("служебные хуки", () => {
  it("следит за шириной элемента", () => {
    let notify: () => void = () => undefined;
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          notify = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    const element = document.createElement("div");
    element.getBoundingClientRect = () => ({ width: 321 }) as DOMRect;
    const { result, unmount } = renderHook(() => useElementWidth({ current: element }));
    expect(result.current).toBe(0);
    renderHook(() => notify());
    expect(result.current).toBe(321);
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  it("без элемента ширина нулевая", () => {
    const { result } = renderHook(() => {
      const ref = useRef<HTMLDivElement>(null);
      return useElementWidth(ref);
    });
    expect(result.current).toBe(0);
  });

  it("открывает переданную картинку один раз и сообщает об ошибке", async () => {
    stubImageDecoding();
    const error = vi.spyOn(toast, "error");
    const onPicture = vi.fn();
    handOff("photo", imageFile());
    renderHook(() => useHandoffPicture("photo", onPicture));
    await waitFor(() => expect(onPicture).toHaveBeenCalledOnce());

    handOff("screenshot", new Blob([""], { type: "image/broken" }));
    renderHook(() => useHandoffPicture("screenshot", onPicture));
    await waitFor(() => expect(error).toHaveBeenCalledWith(expect.stringContaining("Не удалось")));

    const none = vi.fn();
    renderHook(() => useHandoffPicture("photo", none));
    expect(none).not.toHaveBeenCalled();
  });
});
