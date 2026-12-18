import { format } from "date-fns";
import { useEffect, useSyncExternalStore } from "react";

import { optional } from "@/lib/promises";

import { directoryPicker, folderStorage, type DirectoryHandle } from "./fileAccess";

/** Ошибка сохранения или копирования с понятным пользователю текстом */
export class MediaOutputError extends Error {
  override readonly name = "MediaOutputError";
}

/** Имя файла по времени создания: «Скриншот 2026-12-16 14-03-22.png» */
export function timestampName(prefix: string, extension: string, date = new Date()): string {
  return `${prefix} ${format(date, "yyyy-MM-dd HH-mm-ss")}.${extension}`;
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  type = "image/png",
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new MediaOutputError("Не удалось собрать картинку")),
      type,
      quality,
    ),
  );
}

/** Положить картинку в буфер обмена; браузеры принимают только PNG */
export async function copyImage(png: Blob): Promise<void> {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
    throw new MediaOutputError("Браузер не умеет копировать картинки в буфер");
  }
  try {
    await navigator.clipboard.write([new ClipboardItem({ [png.type]: png })]);
  } catch (error) {
    throw new MediaOutputError("Браузер запретил доступ к буферу обмена", { cause: error });
  }
}

/** Скачать файл через временную ссылку */
export function downloadBlob(blob: Blob, fileName: string): void {
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = fileName;
  link.click();
  // Ссылку отзываем позже: браузеру нужно время, чтобы начать скачивание
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

/** «Снимок.png» → «Снимок (2).png» */
export function numberedName(fileName: string, number: number): string {
  if (number < 2) {
    return fileName;
  }
  const dot = fileName.lastIndexOf(".");
  const [base, extension] =
    dot > 0 ? [fileName.slice(0, dot), fileName.slice(dot)] : [fileName, ""];
  return `${base} (${number})${extension}`;
}

async function exists(folder: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try {
    await folder.getFileHandle(name);
    return true;
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") {
      return false;
    }
    throw error;
  }
}

/**
 * Имя, которого ещё нет в папке: имена строятся по времени с точностью до секунды,
 * и два сохранения за одну секунду иначе затёрли бы друг друга
 */
async function freeName(folder: FileSystemDirectoryHandle, fileName: string): Promise<string> {
  for (let number = 1; ; number += 1) {
    const candidate = numberedName(fileName, number);
    if (!(await exists(folder, candidate))) {
      return candidate;
    }
  }
}

/** Папка сохранения: одна на раздел, её видят все инструменты */
class SaveFolder {
  private handle: DirectoryHandle | null = null;
  private loaded = false;
  private readonly listeners = new Set<() => void>();

  /** Выбор папки есть не во всех браузерах; проверяется при каждом обращении */
  get supported(): boolean {
    return directoryPicker() !== undefined;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  name = (): string | null => this.handle?.name ?? null;

  /** Подтянуть папку, выбранную в прошлый раз */
  async restore(): Promise<void> {
    if (this.loaded || !this.supported) {
      return;
    }
    this.loaded = true;
    // Без IndexedDB папку просто выберут заново
    const stored = await optional(folderStorage.load());
    // Пока хранилище читалось, пользователь мог уже выбрать папку: её не затираем
    if (stored && !this.handle) {
      this.set(stored);
    }
  }

  async choose(): Promise<void> {
    const picker = directoryPicker();
    if (!picker) {
      return;
    }
    try {
      const handle = await picker({
        id: "octopus-media",
        mode: "readwrite",
        startIn: "pictures",
      });
      this.set(handle);
      // Папка уже выбрана для этого сеанса; не запомнилась — спросим её в следующий раз
      await optional(folderStorage.save(handle));
    } catch (error) {
      // Закрытое окно выбора — не ошибка
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        throw error;
      }
    }
  }

  async forget(): Promise<void> {
    this.set(null);
    await optional(folderStorage.clear());
  }

  /**
   * Записать файл в папку под свободным именем; null, если папки нет или доступ не дали.
   * Возвращает папку и имя, под которым файл записан
   */
  async write(
    blob: Blob,
    fileName: string,
  ): Promise<{ readonly folder: string; readonly fileName: string } | null> {
    const handle = this.handle;
    if (!handle || !(await this.ensureWritable(handle))) {
      return null;
    }
    const name = await freeName(handle, fileName);
    const file = await handle.getFileHandle(name, { create: true });
    const writable = await file.createWritable();
    await writable.write(blob);
    await writable.close();
    return { folder: handle.name, fileName: name };
  }

  private async ensureWritable(handle: DirectoryHandle): Promise<boolean> {
    const options = { mode: "readwrite" } as const;
    if ((await handle.queryPermission?.(options)) === "granted") {
      return true;
    }
    return (await handle.requestPermission?.(options)) === "granted";
  }

  private set(handle: DirectoryHandle | null) {
    this.handle = handle;
    this.listeners.forEach((listener) => listener());
  }
}

export const saveFolder = new SaveFolder();

export function useSaveFolder() {
  useEffect(() => {
    void saveFolder.restore();
  }, []);
  const name = useSyncExternalStore(saveFolder.subscribe, saveFolder.name);
  return { name, supported: saveFolder.supported };
}

/** Где оказался файл: в выбранной папке (под каким именем) или в загрузках браузера */
type SaveResult =
  | { readonly kind: "folder"; readonly folder: string; readonly fileName: string }
  | { readonly kind: "download" };

/** Сохранить в выбранную папку, а без неё или без доступа к ней — скачать */
export async function saveBlob(blob: Blob, fileName: string): Promise<SaveResult> {
  const saved = await saveFolder.write(blob, fileName).catch(() => null);
  if (saved) {
    return { kind: "folder", ...saved };
  }
  downloadBlob(blob, fileName);
  return { kind: "download" };
}

export function savedMessage(result: SaveResult, fileName: string): string {
  return result.kind === "folder"
    ? `Сохранено в папку «${result.folder}»: ${result.fileName}`
    : `Файл скачан: ${fileName}`;
}
