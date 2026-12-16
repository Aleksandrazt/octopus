import { Check, Copy, Download, Redo2, SlidersHorizontal, Trash2, Undo2, X } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { toast } from "sonner";

import { Button, IconButton } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { errorText } from "@/lib/errors";

import { createCanvas, type Picture } from "../images";
import { useElementWidth } from "../useElementWidth";
import { canvasToBlob, copyImage, saveBlob, savedMessage, timestampName } from "../output";
import type { Rect } from "../region";
import { renderDocument } from "./drawShapes";
import { shapeBounds, textSize, type Annotated } from "./shapes";
import { COLORS, SIZES, TOOL_BY_KEY, TOOLS } from "./tools";
import { useAnnotations, type TextDraft } from "./useAnnotations";

interface AnnotationEditorProps {
  readonly picture: Picture;
  /** Закрыть редактор и вернуться к выбору снимка */
  readonly onClose: () => void;
  /** Открыть результат в фоторедакторе */
  readonly onOpenInPhotoEditor: (image: Blob) => void;
}

/** Собрать итоговую картинку в полном разрешении, без рамки выделения */
async function exportPng(picture: Picture, document: Annotated): Promise<Blob> {
  const area = document.crop ?? { x: 0, y: 0, width: picture.width, height: picture.height };
  const { canvas, context } = createCanvas(area);
  renderDocument(context, picture, document);
  return canvasToBlob(canvas);
}

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/** Пунктирная рамка вокруг выбранной пометки и затемнение вне рамки обрезки */
function drawOverlay(
  ctx: CanvasRenderingContext2D,
  view: Rect,
  selection: Rect | null,
  crop: Rect | null,
  ratio: number,
) {
  ctx.save();
  ctx.translate(-view.x, -view.y);
  if (crop) {
    ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
    ctx.beginPath();
    ctx.rect(view.x, view.y, view.width, view.height);
    ctx.rect(crop.x, crop.y, crop.width, crop.height);
    ctx.fill("evenodd");
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.5 * ratio;
    ctx.strokeRect(crop.x, crop.y, crop.width, crop.height);
  }
  if (selection) {
    const pad = 6 * ratio;
    ctx.strokeStyle = "#2f80ed";
    ctx.lineWidth = 1.5 * ratio;
    ctx.setLineDash([5 * ratio, 4 * ratio]);
    ctx.strokeRect(
      selection.x - pad,
      selection.y - pad,
      selection.width + pad * 2,
      selection.height + pad * 2,
    );
  }
  ctx.restore();
}

/**
 * Редактор скриншота: стрелки, рамки, подписи, номера шагов, маркер и пикселизация
 * поверх снимка, обрезка, отмена, копирование в буфер и сохранение
 */
export function AnnotationEditor({ picture, onClose, onOpenInPhotoEditor }: AnnotationEditorProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const editor = useAnnotations(picture, canvas);
  const displayWidth = useElementWidth(canvas);
  const { document, shapes, view, tool, selected, cropDraft, text, history } = editor;

  useLayoutEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext("2d");
    if (!element || !ctx) {
      return;
    }
    element.width = view.width;
    element.height = view.height;
    const ratio = element.getBoundingClientRect().width
      ? element.width / element.getBoundingClientRect().width
      : 1;
    const viewDocument = { shapes, crop: view };
    renderDocument(ctx, picture, viewDocument);
    const overlayCrop = tool === "crop" ? (cropDraft ?? null) : null;
    drawOverlay(ctx, view, selected ? shapeBounds(selected) : null, overlayCrop, ratio);
  }, [picture, shapes, view, selected, cropDraft, tool]);

  const run = async (action: () => Promise<string>) => {
    try {
      editor.commitText();
      toast.success(await action());
    } catch (error) {
      toast.error(errorText(error, "Не получилось"));
    }
  };

  const copy = () =>
    run(async () => {
      await copyImage(await exportPng(picture, document));
      return "Скриншот скопирован в буфер";
    });

  const save = () =>
    run(async () => {
      const fileName = timestampName("Скриншот", "png");
      return savedMessage(await saveBlob(await exportPng(picture, document), fileName), fileName);
    });

  const toPhotoEditor = async () => {
    editor.commitText();
    onOpenInPhotoEditor(await exportPng(picture, document));
  };

  useShortcuts({
    undo: history.undo,
    redo: history.redo,
    copy,
    save,
    remove: editor.deleteSelected,
    applyCrop: tool === "crop" ? editor.applyCrop : undefined,
    chooseTool: editor.setTool,
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1 border-b border-line bg-sidebar px-3 py-2">
        <div
          role="toolbar"
          aria-label="Инструменты"
          className="flex flex-wrap items-center gap-0.5"
        >
          {TOOLS.map(({ id, label, icon: Icon, key }) => (
            <IconButton
              key={id}
              label={`${label} (${key.toUpperCase()})`}
              aria-pressed={tool === id}
              onClick={() => editor.setTool(id)}
              className={cn(
                tool === id && "bg-accent/20 text-accent hover:bg-accent/25 hover:text-accent",
              )}
            >
              <Icon className="size-4" />
            </IconButton>
          ))}
        </div>
        <Divider />
        <div role="radiogroup" aria-label="Цвет" className="flex items-center gap-1">
          {COLORS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={editor.color === value}
              aria-label={label}
              title={label}
              onClick={() => editor.chooseColor(value)}
              className={cn(
                "size-5 rounded-full border border-white/20 transition-transform hover:scale-110",
                editor.color === value && "ring-2 ring-white ring-offset-2 ring-offset-sidebar",
              )}
              style={{ backgroundColor: value }}
            />
          ))}
        </div>
        <Divider />
        <div role="radiogroup" aria-label="Толщина" className="flex items-center gap-0.5">
          {SIZES.map(({ id, label, factor }) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={editor.size === id}
              aria-label={label}
              title={label}
              onClick={() => editor.chooseSize(id)}
              className={cn(
                "flex size-8 items-center justify-center rounded-md hover:bg-raised",
                editor.size === id && "bg-raised",
              )}
            >
              <span
                className="rounded-full bg-ink"
                style={{ width: factor * 2 + 2, height: factor * 2 + 2 }}
              />
            </button>
          ))}
        </div>
        <Divider />
        <IconButton label="Отменить (Ctrl+Z)" onClick={history.undo} disabled={!history.canUndo}>
          <Undo2 className="size-4" />
        </IconButton>
        <IconButton label="Повторить (Ctrl+Y)" onClick={history.redo} disabled={!history.canRedo}>
          <Redo2 className="size-4" />
        </IconButton>
        <IconButton
          label="Удалить выбранное (Delete)"
          onClick={editor.deleteSelected}
          disabled={!selected}
        >
          <Trash2 className="size-4" />
        </IconButton>
        <div className="ml-auto flex items-center gap-1.5">
          {tool === "crop" ? (
            <Button variant="primary" onClick={editor.applyCrop}>
              <Check className="size-4" />
              {cropDraft ? "Обрезать" : "Без обрезки"}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            onClick={() => void toPhotoEditor()}
            title="Открыть в фоторедакторе"
          >
            <SlidersHorizontal className="size-4" />
            <span className="hidden lg:inline">Фоторедактор</span>
          </Button>
          <Button onClick={() => void copy()} title="Ctrl+C">
            <Copy className="size-4" />
            Копировать
          </Button>
          <Button variant="primary" onClick={() => void save()} title="Ctrl+S">
            <Download className="size-4" />
            Сохранить
          </Button>
          <IconButton label="Закрыть снимок" onClick={onClose}>
            <X className="size-4" />
          </IconButton>
        </div>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto bg-[radial-gradient(#ffffff0d_1px,transparent_1px)] bg-size-[16px_16px] p-6">
        <div className="relative max-h-full max-w-full">
          <canvas
            ref={canvas}
            aria-label="Скриншот с пометками"
            className={cn(
              "block max-h-[calc(100vh-11rem)] max-w-full touch-none rounded-sm shadow-2xl shadow-black/60",
              tool === "select" ? "cursor-default" : "cursor-crosshair",
              tool === "text" && "cursor-text",
            )}
            {...editor.pointer}
          />
          {text ? (
            <TextOverlay
              draft={text}
              scale={displayWidth ? displayWidth / view.width : 1}
              view={view}
              color={editor.color}
              fontSize={textSize(editor.width)}
              onChange={(value) => editor.setText({ ...text, value })}
              onCommit={editor.commitText}
              onCancel={() => editor.setText(null)}
            />
          ) : null}
        </div>
        {tool === "crop" ? (
          <p className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1 text-xs text-white">
            Протяни рамку и нажми Enter
            {cropDraft
              ? ` · ${Math.round(cropDraft.width)} × ${Math.round(cropDraft.height)}`
              : null}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Divider() {
  return <span aria-hidden className="mx-1.5 h-5 w-px bg-line" />;
}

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
function TextOverlay({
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

function useShortcuts(shortcuts: Shortcuts) {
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
