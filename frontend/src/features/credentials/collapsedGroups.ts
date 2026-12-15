import { useCallback, useState } from "react";

/** Ключ localStorage со свёрнутыми группами списка учётных данных */
export const COLLAPSED_GROUPS_KEY = "conductor.credentials.collapsedGroups";

function readCollapsed(): ReadonlySet<string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(COLLAPSED_GROUPS_KEY) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.filter((item) => typeof item === "string") : []);
  } catch {
    return new Set();
  }
}

function writeCollapsed(groups: ReadonlySet<string>) {
  try {
    localStorage.setItem(COLLAPSED_GROUPS_KEY, JSON.stringify([...groups]));
  } catch {
    // Без доступа к хранилищу свёрнутые группы живут до перезагрузки страницы
  }
}

/** Свёрнутые группы списка; выбор переживает перезагрузку страницы */
export function useCollapsedGroups() {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const toggle = useCallback((group: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(group)) {
        next.add(group);
      }
      writeCollapsed(next);
      return next;
    });
  }, []);
  return { collapsed, toggle };
}
