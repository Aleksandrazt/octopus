import { type KeyboardEvent as ReactKeyboardEvent } from "react";

import type { Rect } from "../region";
import type { TextDraft } from "./useAnnotations";

interface TextOverlayProps {
  readonly draft: TextDraft;
  /** Во сколько раз холст уменьшен на экране */
  readonly scale: number;
  readonly view: Rect;
  readonly color: string;
  readonly fontSize: number;
  readonly onChange: (value: string) => void;
  readonly onCommit: () => void;
  readonly onCancel: () => void;
}
/** Поле ввода подписи прямо поверх снимка, в том же масштабе */
export function TextOverlay({
  draft,
  scale,
  view,
  color,
  fontSize,
  onChange,
  onCommit,
  onCancel,
}: TextOverlayProps) {
  const left = (draft.at.x - view.x) * scale;
  const top = (draft.at.y - view.y) * scale;

  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      onCancel();
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      onCommit();
    }
  };

  return (
    <textarea
      autoFocus
      aria-label="Текст подписи"
      value={draft.value}
      placeholder="Подпись"
      rows={Math.max(1, draft.value.split("\n").length)}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      onBlur={onCommit}
      className="absolute resize-none overflow-hidden border border-dashed border-white/60 bg-black/30 p-0 font-semibold leading-[1.25] outline-none placeholder:text-white/50"
      style={{
        left,
        top,
        color,
        fontSize: fontSize * scale,
        minWidth: 120,
        width: `${Math.max(6, ...draft.value.split("\n").map((line) => line.length + 2))}ch`,
      }}
    />
  );
}
