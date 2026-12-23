import { type RefObject, useEffect } from "react";

/** Действия, после которых страницу прокручивает уже сам пользователь */
const USER_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/**
 * Прокрутить страницу к элементу, пока active. Картинки выше догружаются позже и сдвигают
 * элемент, поэтому прокрутка повторяется при каждом изменении высоты списка — до первого
 * действия пользователя, чтобы не отбирать у него прокрутку
 */
export function useScrollIntoView(ref: RefObject<HTMLElement | null>, active: boolean): void {
  useEffect(() => {
    const target = ref.current;
    if (!active || !target) {
      return;
    }
    const scroll = () => target.scrollIntoView({ block: "start" });
    scroll();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(scroll);
    observer.observe(target.parentElement ?? target);
    const stop = () => observer.disconnect();
    USER_EVENTS.forEach((name) => window.addEventListener(name, stop, { passive: true }));
    return () => {
      stop();
      USER_EVENTS.forEach((name) => window.removeEventListener(name, stop));
    };
  }, [ref, active]);
}
