import { useState } from "react";

import { useCreateFolder, useFolders } from "./hooks";

/** Значения списка папок, которые не папка: без папки и новая папка */
export const NO_FOLDER = "";
export const NEW_FOLDER = "new";

/**
 * Выбор папки в окне: имеющаяся, без папки или новая. resolve создаёт новую папку и
 * запоминает её выбранной, поэтому повтор после ошибки не создаст вторую
 */
export function useFolderChoice(initial: string | null | undefined) {
  const [value, setValue] = useState(initial ?? NO_FOLDER);
  const [title, setTitle] = useState("");
  const folders = useFolders().data?.folders ?? [];
  const create = useCreateFolder();
  const resolve = async (): Promise<string | null> => {
    if (value !== NEW_FOLDER) {
      return value === NO_FOLDER ? null : value;
    }
    const id = await create.mutateAsync({ title: title.trim() });
    setValue(id);
    return id;
  };
  return {
    value,
    setValue,
    title,
    setTitle,
    folders,
    resolve,
    ready: value !== NEW_FOLDER || Boolean(title.trim()),
  };
}

export type FolderChoice = ReturnType<typeof useFolderChoice>;
