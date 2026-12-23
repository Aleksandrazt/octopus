import { useEffect, useRef, type RefObject } from "react";
import { useLocation } from "react-router";

/**
 * Строка вкладок, которую листают вбок: после перехода открытая вкладка встаёт на середину.
 * Без этого она могла остаться за краем, например «Плейлисты» трекера на телефоне
 */
export function useCurrentInView<T extends HTMLElement>(): RefObject<T | null> {
  const strip = useRef<T>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    const row = strip.current;
    const current = row?.querySelector("[aria-current=page]");
    if (row && current) {
      const { left, width } = current.getBoundingClientRect();
      const rowLeft = row.getBoundingClientRect().left;
      row.scrollLeft += left - rowLeft - (row.clientWidth - width) / 2;
    }
  }, [pathname]);
  return strip;
}
