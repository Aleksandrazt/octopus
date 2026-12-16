import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fakePicture, installCanvasStub } from "@/test/media";

import { directoryPicker, folderStorage } from "./fileAccess";
import { handOff, takeHandoff } from "./handoff";
import { cropPicture, decodeImage, createCanvas, pictureSize } from "./images";
import {
  canvasToBlob,
  copyImage,
  downloadBlob,
  MediaOutputError,
  numberedName,
  saveBlob,
  savedMessage,
  saveFolder,
  timestampName,
  useSaveFolder,
} from "./output";

afterEach(async () => {
  await saveFolder.forget();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Папка, которая запоминает записанные файлы */
function fakeFolder(permission: PermissionState = "granted", request: PermissionState = "granted") {
  const files = new Map<string, Blob>();
  const handle = {
    name: "Снимки",
    queryPermission: vi.fn(async () => permission),
    requestPermission: vi.fn(async () => request),
    getFileHandle: vi.fn(async (name: string, options?: { create?: boolean }) => {
      if (!options?.create && !files.has(name)) {
        throw new DOMException("missing", "NotFoundError");
      }
      return {
        createWritable: async () => ({
          write: async (blob: Blob) => void files.set(name, blob),
          close: async () => undefined,
        }),
      };
    }),
  };
  return { handle, files };
}

function stubPicker(result: () => Promise<unknown>) {
  const picker = vi.fn(result);
  vi.stubGlobal("showDirectoryPicker", picker);
  return picker;
}

function stubDownloads() {
  const clicks: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicks.push(this.download);
  });
  vi.stubGlobal("URL", {
    ...URL,
    createObjectURL: vi.fn(() => "blob:x"),
    revokeObjectURL: vi.fn(),
  });
  return clicks;
}

describe("сохранение и копирование", () => {
  it("называет файл по времени", () => {
    expect(timestampName("Скриншот", "png", new Date(2026, 11, 16, 14, 3, 22))).toBe(
      "Скриншот 2026-12-16 14-03-22.png",
    );
  });

  it("собирает картинку из холста и сообщает об ошибке", async () => {
    installCanvasStub();
    const blob = await canvasToBlob(fakePicture(), "image/jpeg", 0.9);
    expect(blob.type).toBe("image/jpeg");
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) =>
      callback(null),
    );
    await expect(canvasToBlob(fakePicture())).rejects.toBeInstanceOf(MediaOutputError);
  });

  it("копирует картинку в буфер", async () => {
    const write = vi.fn(async () => undefined);
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(readonly items: Record<string, Blob>) {}
      },
    );
    vi.stubGlobal("navigator", { ...navigator, clipboard: { write } });
    await copyImage(new Blob(["x"], { type: "image/png" }));
    expect(write).toHaveBeenCalledOnce();

    write.mockRejectedValueOnce(new Error("denied"));
    await expect(copyImage(new Blob(["x"], { type: "image/png" }))).rejects.toThrow(
      "Браузер запретил доступ к буферу обмена",
    );
  });

  it("сообщает, что браузер не умеет копировать картинки", async () => {
    vi.stubGlobal("ClipboardItem", undefined);
    await expect(copyImage(new Blob())).rejects.toThrow("не умеет копировать");
  });

  it("скачивает файл и позже отзывает ссылку", () => {
    vi.useFakeTimers();
    const clicks = stubDownloads();
    downloadBlob(new Blob(["x"]), "file.png");
    expect(clicks).toEqual(["file.png"]);
    vi.runAllTimers();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:x");
  });

  it("без папки скачивает файл", async () => {
    const clicks = stubDownloads();
    const result = await saveBlob(new Blob(["x"]), "a.png");
    expect(result).toEqual({ kind: "download" });
    expect(clicks).toEqual(["a.png"]);
    expect(savedMessage(result, "a.png")).toBe("Файл скачан: a.png");
  });

  it("сохраняет в выбранную папку", async () => {
    const { handle, files } = fakeFolder("prompt", "granted");
    stubPicker(async () => handle);
    expect(saveFolder.supported).toBe(true);
    await saveFolder.choose();
    expect(saveFolder.name()).toBe("Снимки");

    const result = await saveBlob(new Blob(["x"]), "b.png");
    expect(result).toEqual({ kind: "folder", folder: "Снимки", fileName: "b.png" });
    expect(files.has("b.png")).toBe(true);
    expect(handle.requestPermission).toHaveBeenCalled();
    expect(savedMessage(result, "b.png")).toBe("Сохранено в папку «Снимки»: b.png");
  });

  it("не затирает файл с тем же именем, а нумерует новый", async () => {
    const { handle, files } = fakeFolder();
    stubPicker(async () => handle);
    await saveFolder.choose();
    await saveBlob(new Blob(["1"]), "Снимок.png");
    await saveBlob(new Blob(["2"]), "Снимок.png");
    const third = await saveBlob(new Blob(["3"]), "Снимок.png");
    expect([...files.keys()]).toEqual(["Снимок.png", "Снимок (2).png", "Снимок (3).png"]);
    expect(savedMessage(third, "Снимок.png")).toBe("Сохранено в папку «Снимки»: Снимок (3).png");
    expect(numberedName("README", 2)).toBe("README (2)");
  });

  it("при сбое папки скачивает файл", async () => {
    const { handle } = fakeFolder();
    handle.getFileHandle.mockRejectedValue(new DOMException("busy", "NoModificationAllowedError"));
    stubPicker(async () => handle);
    const clicks = stubDownloads();
    await saveFolder.choose();
    expect(await saveBlob(new Blob(["x"]), "e.png")).toEqual({ kind: "download" });
    expect(clicks).toEqual(["e.png"]);
  });

  it("без разрешения на папку скачивает файл", async () => {
    const { handle } = fakeFolder("prompt", "denied");
    stubPicker(async () => handle);
    const clicks = stubDownloads();
    await saveFolder.choose();
    expect(await saveBlob(new Blob(["x"]), "c.png")).toEqual({ kind: "download" });
    expect(clicks).toEqual(["c.png"]);
  });

  it("при уже выданном разрешении не спрашивает снова", async () => {
    const { handle } = fakeFolder("granted");
    stubPicker(async () => handle);
    await saveFolder.choose();
    await saveBlob(new Blob(["x"]), "d.png");
    expect(handle.requestPermission).not.toHaveBeenCalled();
  });

  it("закрытое окно выбора папки — не ошибка, остальные ошибки пробрасываются", async () => {
    stubPicker(async () => {
      throw new DOMException("closed", "AbortError");
    });
    await expect(saveFolder.choose()).resolves.toBeUndefined();
    stubPicker(async () => {
      throw new Error("boom");
    });
    await expect(saveFolder.choose()).rejects.toThrow("boom");
  });

  it("без поддержки выбора папки ничего не делает", async () => {
    expect(directoryPicker()).toBeUndefined();
    expect(saveFolder.supported).toBe(false);
    await saveFolder.choose();
    expect(saveFolder.name()).toBeNull();
  });

  it("хук показывает имя папки и подписывается на изменения", async () => {
    const { handle } = fakeFolder();
    stubPicker(async () => handle);
    const { result } = renderHook(() => useSaveFolder());
    expect(result.current).toEqual({ name: null, supported: true });
    await act(() => saveFolder.choose());
    await waitFor(() => expect(result.current.name).toBe("Снимки"));
    await act(() => saveFolder.forget());
    expect(result.current.name).toBeNull();
  });
});

/** IndexedDB в памяти: ровно столько, сколько использует хранилище папки */
function fakeIndexedDb(fail = false) {
  const data = new Map<IDBValidKey, unknown>();
  const request = (result: unknown) => {
    const req: Record<string, unknown> = { result, error: null };
    queueMicrotask(() =>
      fail ? (req.onerror as () => void)?.() : (req.onsuccess as () => void)?.(),
    );
    return req;
  };
  const store = {
    get: (key: IDBValidKey) => request(data.get(key)),
    put: (value: unknown, key: IDBValidKey) => {
      data.set(key, value);
      return request(key);
    },
    delete: (key: IDBValidKey) => {
      data.delete(key);
      return request(undefined);
    },
  };
  const db = {
    transaction: () => ({ objectStore: () => store }),
    createObjectStore: vi.fn(),
    close: vi.fn(),
  };
  return {
    open: () => {
      const req: Record<string, unknown> = { result: db, error: null };
      queueMicrotask(() => {
        (req.onupgradeneeded as () => void)?.();
        (req.onsuccess as () => void)?.();
      });
      return req;
    },
    db,
  };
}

describe("хранилище папки", () => {
  it("без IndexedDB ничего не хранит", async () => {
    await expect(folderStorage.load()).resolves.toBeUndefined();
  });

  it("сохраняет, читает и забывает папку", async () => {
    vi.stubGlobal("indexedDB", fakeIndexedDb());
    await folderStorage.save({ name: "Папка" } as never);
    await expect(folderStorage.load()).resolves.toEqual({ name: "Папка" });
    await folderStorage.clear();
    await expect(folderStorage.load()).resolves.toBeUndefined();
  });

  it("сообщает об ошибке запроса", async () => {
    vi.stubGlobal("indexedDB", fakeIndexedDb(true));
    await expect(folderStorage.load()).rejects.toThrow("IndexedDB недоступна");
  });

  it("подтягивает папку, выбранную в прошлый раз", async () => {
    vi.stubGlobal("indexedDB", fakeIndexedDb());
    const { handle } = fakeFolder();
    stubPicker(async () => handle);
    await folderStorage.save(handle as never);
    // Свежий модуль: папку из хранилища читает только первый вызов
    vi.resetModules();
    const fresh = await import("./output");
    await fresh.saveFolder.restore();
    expect(fresh.saveFolder.name()).toBe("Снимки");
    await fresh.saveFolder.forget();
    await fresh.saveFolder.restore();
    expect(fresh.saveFolder.name()).toBeNull();
  });
});

describe("картинки и передача между инструментами", () => {
  it("передаёт картинку один раз", () => {
    const image = new Blob(["x"]);
    handOff("photo", image);
    expect(takeHandoff("screenshot")).toBeUndefined();
    expect(takeHandoff("photo")).toBe(image);
    expect(takeHandoff("photo")).toBeUndefined();
  });

  it("вырезает часть картинки и знает её размер", () => {
    const stub = installCanvasStub();
    const picture = fakePicture(100, 50);
    expect(pictureSize(picture)).toEqual({ width: 100, height: 50 });
    const crop = cropPicture(picture, { x: 10, y: 5, width: 20, height: 10 });
    expect([crop.width, crop.height]).toEqual([20, 10]);
    expect(stub.calls2d.find((call) => call.name === "drawImage")?.args.slice(1)).toEqual([
      10, 5, 20, 10, 0, 0, 20, 10,
    ]);
  });

  it("сообщает, что холст недоступен", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    expect(() => createCanvas({ width: 1, height: 1 })).toThrow(MediaOutputError);
  });

  it("расшифровывает картинку и сообщает о неподдерживаемом формате", async () => {
    const bitmap = fakePicture();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => bitmap),
    );
    await expect(decodeImage(new Blob())).resolves.toBe(bitmap);
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => {
        throw new Error("bad");
      }),
    );
    await expect(decodeImage(new Blob())).rejects.toThrow("формат не поддерживается");
  });
});
