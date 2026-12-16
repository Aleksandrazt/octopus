/**
 * Типы File System Access API, которых ещё нет в стандартной библиотеке TypeScript.
 * Выбор папки есть в Chrome и Edge; в остальных браузерах файл скачивается
 */

export type PermissionMode = "read" | "readwrite";

export interface DirectoryHandle extends FileSystemDirectoryHandle {
  queryPermission?: (options: { mode: PermissionMode }) => Promise<PermissionState>;
  requestPermission?: (options: { mode: PermissionMode }) => Promise<PermissionState>;
}

interface DirectoryPickerOptions {
  readonly id?: string;
  readonly mode?: PermissionMode;
  readonly startIn?: "pictures" | "videos" | "documents" | "downloads" | "desktop";
}

type ShowDirectoryPicker = (options?: DirectoryPickerOptions) => Promise<DirectoryHandle>;

export function directoryPicker(): ShowDirectoryPicker | undefined {
  const picker: unknown = Reflect.get(window, "showDirectoryPicker");
  return typeof picker === "function"
    ? (options) => Reflect.apply(picker, window, [options]) as Promise<DirectoryHandle>
    : undefined;
}

const DB_NAME = "conductor-media";
const STORE = "handles";
const FOLDER_KEY = "save-folder";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB недоступна"));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest,
): Promise<T | undefined> {
  if (typeof indexedDB === "undefined") {
    return undefined;
  }
  const db = await openDatabase();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const request = action(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result as T | undefined);
      request.onerror = () => reject(request.error ?? new Error("IndexedDB недоступна"));
    });
  } finally {
    db.close();
  }
}

/**
 * Папку нельзя положить в localStorage, но IndexedDB хранит сам дескриптор, поэтому
 * выбор переживает перезагрузку; разрешение на запись браузер спросит при первом сохранении
 */
export const folderStorage = {
  load: () => withStore<DirectoryHandle>("readonly", (store) => store.get(FOLDER_KEY)),
  save: (handle: DirectoryHandle) =>
    withStore<IDBValidKey>("readwrite", (store) => store.put(handle, FOLDER_KEY)),
  clear: () => withStore<undefined>("readwrite", (store) => store.delete(FOLDER_KEY)),
};
