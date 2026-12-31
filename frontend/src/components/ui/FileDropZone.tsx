import { Upload } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent,
  type ReactNode,
} from "react";

import { cn } from "@/lib/cn";
import { clipboardFiles } from "@/lib/files";

/** Поле ввода или редактор текста */
function isTextTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

/**
 * Файлы вставки, которые нужно забрать в загрузку. Текст в поле ввода вставляется как обычно:
 * Word и браузер кладут рядом с текстом его картинку, и она не должна уйти в загрузку
 */
function pastedFiles(event: { target: EventTarget | null; clipboardData: DataTransfer | null }) {
  const data = event.clipboardData;
  if (isTextTarget(event.target) && data?.types.includes("text/plain")) {
    return [];
  }
  return clipboardFiles(data);
}

/** Вставка в окне, открытом поверх зоны: картинка предназначена ему, а не странице под ним */
function inOtherDialog(target: EventTarget | null, zone: Node | null): boolean {
  const dialog =
    target instanceof Element ? target.closest('[role="dialog"], [role="alertdialog"]') : null;
  return dialog !== null && !dialog.contains(zone);
}

/** Перетаскивают файлы, а не выделенный текст или ссылку со страницы */
function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer.types).includes("Files");
}

interface FileDropZoneProps {
  /** Получает файлы как есть; проверку типа и размера делает вызывающий */
  readonly onFiles: (files: File[]) => void;
  readonly disabled?: boolean;
  /**
   * Принимать вставку из буфера в любом месте страницы, а не только внутри зоны, кроме
   * окон поверх неё.
   * Для страниц и окон с одной зоной загрузки
   */
  readonly pasteAnywhere?: boolean;
  readonly className?: string;
  /** Текст на подсветке во время перетаскивания */
  readonly dropLabel?: string;
  readonly children: ReactNode;
}

/**
 * Зона загрузки: файлы можно перетащить мышью или вставить из буфера обмена (Ctrl+V).
 * Вставка внутри зоны работает и при фокусе в её полях: текст вставляется как обычно,
 * а файлы из буфера уходят в загрузку
 */
export function FileDropZone({
  onFiles,
  disabled = false,
  pasteAnywhere = false,
  className,
  dropLabel = "Отпусти, чтобы добавить",
  children,
}: FileDropZoneProps) {
  const [dragging, setDragging] = useState(false);
  // dragenter и dragleave приходят и от вложенных элементов, поэтому считаем глубину
  const depth = useRef(0);
  const zone = useRef<HTMLDivElement>(null);
  const latest = useRef({ onFiles, disabled });
  useEffect(() => {
    latest.current = { onFiles, disabled };
  });

  useEffect(() => {
    if (!pasteAnywhere) {
      return undefined;
    }
    const handlePaste = (event: ClipboardEvent) => {
      const insideZone = event.target instanceof Node && zone.current?.contains(event.target);
      if (latest.current.disabled || insideZone || inOtherDialog(event.target, zone.current)) {
        return;
      }
      const files = pastedFiles(event);
      if (files.length) {
        event.preventDefault();
        latest.current.onFiles(files);
      }
    };
    document.addEventListener("paste", handlePaste);
    return () => document.removeEventListener("paste", handlePaste);
  }, [pasteAnywhere]);

  const handlePaste = (event: ReactClipboardEvent) => {
    // События React всплывают и из порталов: окно, открытое из зоны, на странице лежит вне её
    if (event.target instanceof Node && !zone.current?.contains(event.target)) {
      return;
    }
    const files = pastedFiles(event);
    if (disabled || !files.length) {
      return;
    }
    event.preventDefault();
    onFiles(files);
  };

  const handleDragEnter = (event: DragEvent) => {
    if (disabled || !hasFiles(event)) {
      return;
    }
    event.preventDefault();
    depth.current += 1;
    setDragging(true);
  };

  const handleDragOver = (event: DragEvent) => {
    if (!hasFiles(event)) {
      return;
    }
    // Без preventDefault браузер откроет брошенный файл во вкладке и уведёт со страницы,
    // поэтому выключенная зона тоже перехватывает файл, но показывает запрет
    event.preventDefault();
    event.dataTransfer.dropEffect = disabled ? "none" : "copy";
  };

  const handleDragLeave = () => {
    depth.current = Math.max(0, depth.current - 1);
    if (!depth.current) {
      setDragging(false);
    }
  };

  const handleDrop = (event: DragEvent) => {
    depth.current = 0;
    setDragging(false);
    if (!hasFiles(event)) {
      return;
    }
    event.preventDefault();
    if (disabled) {
      return;
    }
    const files = Array.from(event.dataTransfer.files);
    if (files.length) {
      onFiles(files);
    }
  };

  return (
    <div
      ref={zone}
      data-testid="file-drop-zone"
      className={cn("relative", className)}
      onPaste={handlePaste}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {children}
      {dragging ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 rounded-xl border-2 border-dashed border-accent bg-surface/85 text-sm font-medium text-accent"
        >
          <Upload className="size-5" />
          {dropLabel}
        </div>
      ) : null}
    </div>
  );
}

/** Подсказка рядом с кнопкой выбора файлов */
export function DropHint({ className }: { readonly className?: string }) {
  return (
    <span className={cn("text-xs text-muted", className)}>
      или перетащи сюда, или вставь Ctrl+V
    </span>
  );
}
