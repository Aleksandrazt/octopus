import { useSyncExternalStore } from "react";

/** Окно уже боковой панели: раскладка телефона, граница та же, что у md в Tailwind */
export const PHONE_QUERY = "(width < 48rem)";

/** Список условий браузера; в окружении без matchMedia, например в тестах, его нет */
function mediaList(query: string): MediaQueryList | null {
  return typeof window.matchMedia === "function" ? window.matchMedia(query) : null;
}

/** Выполняется ли медиазапрос сейчас; следит за поворотом экрана и шириной окна */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const list = mediaList(query);
      list?.addEventListener("change", notify);
      return () => list?.removeEventListener("change", notify);
    },
    () => mediaList(query)?.matches ?? false,
  );
}
