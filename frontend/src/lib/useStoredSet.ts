import { useCallback, useState } from "react";

function readSet(storageKey: string): ReadonlySet<string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.filter((item) => typeof item === "string") : []);
  } catch {
    return new Set();
  }
}

function writeSet(storageKey: string, values: ReadonlySet<string>) {
  try {
    localStorage.setItem(storageKey, JSON.stringify([...values]));
  } catch {
    // Без доступа к хранилищу набор живёт до перезагрузки страницы
  }
}

/**
 * Набор строк в localStorage, например свёрнутые группы списка; выбор переживает
 * перезагрузку страницы, испорченное значение читается как пустой набор
 */
export function useStoredSet(storageKey: string) {
  const [values, setValues] = useState(() => readSet(storageKey));
  const update = useCallback(
    (change: (next: Set<string>) => void) =>
      setValues((current) => {
        const next = new Set(current);
        change(next);
        writeSet(storageKey, next);
        return next;
      }),
    [storageKey],
  );
  const toggle = useCallback(
    (value: string) =>
      update((next) => {
        if (!next.delete(value)) next.add(value);
      }),
    [update],
  );
  const replace = useCallback(
    (items: Iterable<string>) =>
      update((next) => {
        next.clear();
        for (const item of items) next.add(item);
      }),
    [update],
  );
  return { values, toggle, replace };
}
