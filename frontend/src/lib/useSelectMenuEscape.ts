import { useEffect } from "react";

/**
 * Esc в открытом меню select закрывает только меню. Фокус стоит на пункте, лишь пока меню
 * открыто. Окна Radix ловят Esc на документе и отменяют действие браузера, поэтому событие
 * останавливается раньше, на window: само меню браузер закрывает без обработчиков
 */
export function useSelectMenuEscape() {
  useEffect(() => {
    const keepWindowOpen = (event: KeyboardEvent) => {
      if (event.key === "Escape" && event.target instanceof HTMLOptionElement) {
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", keepWindowOpen, { capture: true });
    return () => window.removeEventListener("keydown", keepWindowOpen, { capture: true });
  }, []);
}
