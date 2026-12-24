import { useEffect, useRef, type RefObject } from "react";
import { useLocation } from "react-router";

/**
 * Строка вкладок или фильтров, которую листают вбок: открытая вкладка и нажатый фильтр встают
 * на середину. Без этого они могли остаться за краем, например «Плейлисты» трекера на телефоне
 */
export function useCurrentInView<T extends HTMLElement>(): RefObject<T | null> {
  const strip = useRef<T>(null);
  const { pathname, search } = useLocation();
  useEffect(() => {
    const row = strip.current;
    const current = row?.querySelector("[aria-current=page], [aria-pressed=true]");
    if (row && current) {
      const { left, width } = current.getBoundingClientRect();
      const rowLeft = row.getBoundingClientRect().left;
      row.scrollLeft += left - rowLeft - (row.clientWidth - width) / 2;
    }
  }, [pathname, search]);
  return strip;
}
