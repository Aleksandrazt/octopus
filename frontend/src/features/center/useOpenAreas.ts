import { useCallback, useState } from "react";

function storageKey(scope: string) {
  return `center.${scope}.openAreas`;
}

function readOpen(scope: string, initial: ReadonlyArray<string>): ReadonlySet<string> {
  try {
    const stored = localStorage.getItem(storageKey(scope));
    const parsed: unknown = stored ? JSON.parse(stored) : initial;
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((area): area is string => typeof area === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

/**
 * Развёрнутые ветки дерева сервисов; пока выбора нет, развёрнуты ветки initial. Выбор
 * переживает перезагрузку страницы
 */
export function useOpenAreas(scope: string, initial: ReadonlyArray<string> = []) {
  const [open, setOpen] = useState(() => readOpen(scope, initial));

  const save = useCallback(
    (next: ReadonlySet<string>) => {
      setOpen(next);
      try {
        localStorage.setItem(storageKey(scope), JSON.stringify([...next]));
      } catch {
        // Без хранилища выбор живёт до перезагрузки
      }
    },
    [scope],
  );

  return {
    has: (area: string) => open.has(area),
    all: (areas: ReadonlyArray<string>) => areas.every((area) => open.has(area)),
    toggle: (area: string) => {
      const next = new Set(open);
      if (!next.delete(area)) next.add(area);
      save(next);
    },
    expand: (area: string) => (open.has(area) ? undefined : save(new Set([...open, area]))),
    expandAll: (areas: ReadonlyArray<string>) => save(new Set(areas)),
    collapseAll: () => save(new Set()),
  };
}
