import { useCallback, useState } from "react";

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const stored = localStorage.getItem(key);
    return stored === null ? fallback : stored === "true";
  } catch {
    return fallback;
  }
}

/** Флажок интерфейса (свёрнута ли панель и т. п.), который переживает перезагрузку страницы */
export function useStoredFlag(key: string, fallback: boolean) {
  const [value, setValue] = useState(() => readFlag(key, fallback));
  const toggle = useCallback(() => {
    setValue((current) => {
      const next = !current;
      try {
        localStorage.setItem(key, String(next));
      } catch {
        // Без доступа к хранилищу выбор живёт до перезагрузки страницы
      }
      return next;
    });
  }, [key]);
  return [value, toggle] as const;
}
