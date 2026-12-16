import { useLayoutEffect, useState, type RefObject } from "react";

/** Ширина элемента на экране; следит за изменением размера окна и содержимого */
export function useElementWidth(element: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const target = element.current;
    if (!target || typeof ResizeObserver === "undefined") {
      return undefined;
    }
    // Наблюдатель сообщает размер сразу после подключения и при каждом изменении
    const observer = new ResizeObserver(() => setWidth(target.getBoundingClientRect().width));
    observer.observe(target);
    return () => observer.disconnect();
  }, [element]);
  return width;
}
