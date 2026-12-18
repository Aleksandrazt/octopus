import { useEffect, useRef } from "react";

import { TOOL_BY_KEY } from "./tools";
import { useAnnotations } from "./useAnnotations";

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}
interface Shortcuts {
  readonly undo: () => void;
  readonly redo: () => void;
  readonly copy: () => Promise<void>;
  readonly save: () => Promise<void>;
  readonly remove: () => void;
  readonly applyCrop?: () => void;
  readonly chooseTool: (tool: Parameters<ReturnType<typeof useAnnotations>["setTool"]>[0]) => void;
}
/** Ctrl-сочетания редактора: ключ — клавиша вместе с Ctrl */
const CTRL_ACTIONS: Record<string, (shortcuts: Shortcuts, shift: boolean) => void> = {
  z: (shortcuts, shift) => (shift ? shortcuts.redo() : shortcuts.undo()),
  y: (shortcuts) => shortcuts.redo(),
  c: (shortcuts) => void shortcuts.copy(),
  s: (shortcuts) => void shortcuts.save(),
};
export function useShortcuts(shortcuts: Shortcuts) {
  const latest = useRef(shortcuts);
  useEffect(() => {
    latest.current = shortcuts;
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTyping(event.target)) {
        return;
      }
      const current = latest.current;
      const key = event.key.toLowerCase();
      const ctrlAction = event.ctrlKey || event.metaKey ? CTRL_ACTIONS[key] : undefined;
      if (ctrlAction) {
        // Ctrl+C с выделенным текстом страницы копирует текст, а не снимок
        if (key === "c" && window.getSelection()?.toString()) {
          return;
        }
        event.preventDefault();
        ctrlAction(current, event.shiftKey);
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        current.remove();
      } else if (event.key === "Enter" && current.applyCrop) {
        current.applyCrop();
      } else {
        const tool = TOOL_BY_KEY.get(key);
        if (tool) {
          current.chooseTool(tool);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
