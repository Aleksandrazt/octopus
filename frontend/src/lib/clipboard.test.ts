import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { copyText, SECRET_CLEAR_MS, SECRET_COPY } from "./clipboard";

interface FakeClipboard {
  text: string;
  readonly writeText: ReturnType<typeof vi.fn>;
  readonly readText: ReturnType<typeof vi.fn>;
}

function installClipboard(): FakeClipboard {
  const clipboard: FakeClipboard = {
    text: "",
    writeText: vi.fn(async (value: string) => {
      clipboard.text = value;
    }),
    readText: vi.fn(async () => clipboard.text),
  };
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
  return clipboard;
}

function installPermission(query: () => Promise<{ state: string }>) {
  Object.defineProperty(navigator, "permissions", { value: { query }, configurable: true });
}

/** Дождаться таймера очистки и цепочки обещаний внутри него */
async function passClearDelay() {
  await vi.advanceTimersByTimeAsync(SECRET_CLEAR_MS);
}

describe("copyText", () => {
  let clipboard: FakeClipboard;

  beforeEach(() => {
    vi.useFakeTimers();
    clipboard = installClipboard();
    installPermission(async () => ({ state: "granted" }));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("без параметров не очищает буфер", async () => {
    await copyText("plain");
    await passClearDelay();

    expect(clipboard.text).toBe("plain");
  });

  it("очищает секрет, если он всё ещё в буфере", async () => {
    await copyText("secret", SECRET_COPY);
    await vi.advanceTimersByTimeAsync(SECRET_CLEAR_MS - 1);
    expect(clipboard.text).toBe("secret");

    await vi.advanceTimersByTimeAsync(1);
    expect(clipboard.text).toBe("");
  });

  it("не трогает буфер, если в нём уже другой текст", async () => {
    await copyText("secret", SECRET_COPY);
    clipboard.text = "copied elsewhere";
    await passClearDelay();

    expect(clipboard.text).toBe("copied elsewhere");
  });

  it("не стирает текст, скопированный в приложении позже", async () => {
    await copyText("secret", SECRET_COPY);
    await copyText("next");
    await passClearDelay();

    expect(clipboard.text).toBe("next");
  });

  it("без права на чтение очищает буфер, не спрашивая пользователя", async () => {
    installPermission(async () => ({ state: "prompt" }));

    await copyText("secret", SECRET_COPY);
    await passClearDelay();

    expect(clipboard.readText).not.toHaveBeenCalled();
    expect(clipboard.text).toBe("");
  });

  it("очищает буфер, если браузер не знает clipboard-read", async () => {
    installPermission(() => Promise.reject(new TypeError("unknown permission")));

    await copyText("secret", SECRET_COPY);
    await passClearDelay();

    expect(clipboard.text).toBe("");
  });

  it("молча пропускает очистку, если браузер запретил чтение", async () => {
    clipboard.readText.mockRejectedValue(new Error("denied"));

    await copyText("secret", SECRET_COPY);
    await passClearDelay();

    expect(clipboard.text).toBe("secret");
  });

  it("сообщает понятной ошибкой, если запись запрещена", async () => {
    clipboard.writeText.mockRejectedValue(new Error("denied"));

    await expect(copyText("secret", SECRET_COPY)).rejects.toThrow(
      "браузер запретил доступ к буферу обмена",
    );
  });
});
