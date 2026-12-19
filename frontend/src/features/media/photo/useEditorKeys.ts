import { useEffect, useRef } from "react";

interface EditorKeys {
  readonly undo: () => void;
  readonly redo: () => void;
  readonly save: () => Promise<void>;
  readonly copy: () => Promise<void>;
  readonly compare: (on: boolean) => void;
}
const COMPARE_KEY = "\\";
/** Ctrl+Z, Ctrl+Y, Ctrl+S, Ctrl+C и сравнение с исходником, пока зажата \ */
export function useEditorKeys(keys: EditorKeys) {
  const latest = useRef(keys);
  useEffect(() => {
    latest.current = keys;
  });

  useEffect(() => {
    const actions: Record<string, (shift: boolean) => void> = {
      z: (shift) => (shift ? latest.current.redo() : latest.current.undo()),
      y: () => latest.current.redo(),
      s: () => void latest.current.save(),
      c: () => void latest.current.copy(),
    };
    const onKeyDown = (event: KeyboardEvent) => {
      // В полях ввода клавиши правят набранный текст, а не картинку
      const typing =
        event.target instanceof HTMLTextAreaElement ||
        (event.target instanceof HTMLInputElement && event.target.type !== "range");
      if (typing) {
        return;
      }
      if (event.key === COMPARE_KEY) {
        latest.current.compare(true);
        return;
      }
      const action = event.ctrlKey || event.metaKey ? actions[event.key.toLowerCase()] : undefined;
      if (action && !window.getSelection()?.toString()) {
        event.preventDefault();
        action(event.shiftKey);
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === COMPARE_KEY) {
        latest.current.compare(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);
}
