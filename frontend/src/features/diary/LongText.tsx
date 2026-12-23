import { ChevronDown, ChevronUp } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui";
import { cn } from "@/lib/cn";

/** Текст длиннее показывается началом: столько знаков или строк занимают около экрана */
const LONG_TEXT_CHARS = 900;
const LONG_TEXT_LINES = 12;

function isLong(text: string): boolean {
  return text.length > LONG_TEXT_CHARS || text.split("\n").length > LONG_TEXT_LINES;
}

/**
 * Текст записи. Длинный показывается началом, чтобы следующие записи дня были рядом;
 * «Показать полностью» раскрывает его. Кнопка «Свернуть» остаётся внизу экрана, пока
 * текст читают, и возвращает к его началу
 */
export function LongText({ text }: { readonly text: string }) {
  const [open, setOpen] = useState(false);
  const block = useRef<HTMLDivElement>(null);
  const long = isLong(text);

  const collapse = () => {
    setOpen(false);
    // Без возврата страница осталась бы далеко под свёрнутой записью
    if ((block.current?.getBoundingClientRect().top ?? 0) < 0) {
      block.current?.scrollIntoView({ block: "start" });
    }
  };

  return (
    <div ref={block} className="flex scroll-mt-28 flex-col items-start gap-2">
      <p
        className={cn(
          "w-full text-sm leading-relaxed break-words whitespace-pre-wrap",
          long && !open && "line-clamp-8",
        )}
      >
        {text}
      </p>
      {long ? (
        <Button
          size="sm"
          aria-expanded={open}
          className={cn(open && "sticky bottom-3 self-end shadow-lg")}
          onClick={open ? collapse : () => setOpen(true)}
        >
          {open ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          {open ? "Свернуть" : "Показать полностью"}
        </Button>
      ) : null}
    </div>
  );
}
