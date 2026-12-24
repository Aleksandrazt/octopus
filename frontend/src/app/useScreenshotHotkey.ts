import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router";

import { isTyping } from "@/lib/keyboard";
import { SCREENSHOT_PATH, type ScreenshotRequest } from "@/lib/screenshotRequest";

/** Физическая клавиша S: сочетание работает и в русской раскладке, где на ней «Ы» */
const HOTKEY_CODE = "KeyS";

/** Остальные инструменты раздела: уход со страницы прервал бы запись или стёр правки фото */
function isBusyTool(pathname: string): boolean {
  return pathname.startsWith("/media/") && pathname !== SCREENSHOT_PATH;
}

/**
 * Alt+S в любом разделе открывает скриншоты и сразу просит выбрать экран. Не срабатывает
 * при наборе текста и в открытом окне: переход закрыл бы несохранённую форму
 */
export function useScreenshotHotkey(): void {
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const pressed =
        event.code === HOTKEY_CODE &&
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        !event.repeat;
      if (!pressed || isTyping(event.target) || isBusyTool(pathname)) {
        return;
      }
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
        return;
      }
      event.preventDefault();
      const state: ScreenshotRequest = { captureScreen: true };
      void navigate(SCREENSHOT_PATH, { state });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, pathname]);
}
