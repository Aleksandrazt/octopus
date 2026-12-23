import { ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { cn } from "@/lib/cn";

import { IconButton } from "./Button";

/** Доля видимой ширины за одно нажатие: крайний элемент остаётся на виду как ориентир */
const PAGE_SHARE = 0.75;
/** Дробный масштаб экрана не даёт прокрутке дойти до края ровно */
const EDGE_TOLERANCE = 2;

interface ScrollRowProps {
  /** Что листают, для подписей стрелок: «записи» */
  readonly subject: string;
  /** Элементы li */
  readonly children: ReactNode;
}

/**
 * Список в одну строку без полосы прокрутки: если элементы не помещаются, край плавно
 * затухает и на нём появляется стрелка. Пальцем и тачпадом строка листается как обычно
 */
export function ScrollRow({ subject, children }: ScrollRowProps) {
  const row = useRef<HTMLUListElement>(null);
  const [hidden, setHidden] = useState({ before: false, after: false });

  const measure = () => {
    const list = row.current;
    if (!list) {
      return;
    }
    const before = list.scrollLeft > EDGE_TOLERANCE;
    const after = list.scrollWidth - list.clientWidth - list.scrollLeft > EDGE_TOLERANCE;
    setHidden((current) =>
      current.before === before && current.after === after ? current : { before, after },
    );
  };

  // Состав строки меняется вместе с children, поэтому края пересчитываются после отрисовки
  useEffect(measure);
  useEffect(() => {
    const list = row.current;
    if (!list || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  const page = (direction: 1 | -1) => {
    const list = row.current;
    list?.scrollBy({ left: direction * list.clientWidth * PAGE_SHARE, behavior: "smooth" });
  };

  return (
    <div className="relative">
      <ul
        ref={row}
        onScroll={measure}
        // Отступ прокрутки не даёт стрелке закрыть элемент, к которому перешли клавишей Tab
        className="flex scroll-px-12 [scrollbar-width:none] gap-1.5 overflow-x-auto p-0.5"
      >
        {children}
      </ul>
      {hidden.before ? (
        <Edge className="left-0 bg-linear-to-r pr-6">
          <IconButton size="sm" label={`Предыдущие ${subject}`} onClick={() => page(-1)}>
            <ChevronLeft className="size-4" />
          </IconButton>
        </Edge>
      ) : null}
      {hidden.after ? (
        <Edge className="right-0 bg-linear-to-l pl-6">
          <IconButton size="sm" label={`Следующие ${subject}`} onClick={() => page(1)}>
            <ChevronRight className="size-4" />
          </IconButton>
        </Edge>
      ) : null}
    </div>
  );
}

/** Затухающий край строки со стрелкой; нажатия мимо стрелки достаются элементам под ним */
function Edge({ className, children }: { className: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-y-0 flex items-center from-canvas from-60% to-transparent *:pointer-events-auto",
        className,
      )}
    >
      {children}
    </div>
  );
}
