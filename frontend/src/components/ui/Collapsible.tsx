import { ChevronDown } from "lucide-react";
import { type ReactNode, useId } from "react";

import { cn } from "@/lib/cn";

import { FOCUS_RING } from "./styles";

interface CollapsibleProps {
  readonly title: string;
  readonly open: boolean;
  readonly onToggle: () => void;
  /** Краткий итог рядом с заголовком: виден и в свёрнутом блоке */
  readonly summary?: ReactNode;
  /** Действия справа: ссылки и кнопки, которые не сворачивают блок */
  readonly actions?: ReactNode;
  /** Уровень заголовка на странице */
  readonly level?: 2 | 3 | 4;
  /** Элемент блока: article — для самостоятельной карточки */
  readonly as?: "section" | "article";
  readonly className?: string;
  readonly titleClassName?: string;
  readonly children: ReactNode;
}

/** Сворачиваемый блок: нажатие на заголовок прячет и показывает содержимое */
export function Collapsible({
  title,
  open,
  onToggle,
  summary,
  actions,
  level = 2,
  as: Block = "section",
  className,
  titleClassName,
  children,
}: CollapsibleProps) {
  const contentId = useId();
  const Heading = `h${level}` as const;
  return (
    <Block aria-label={title} className={cn("flex min-w-0 flex-col gap-3", className)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Heading className="min-w-0">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? contentId : undefined}
            onClick={onToggle}
            className={cn(
              "flex max-w-full items-center gap-1.5 rounded-md text-left font-medium hover:text-accent",
              FOCUS_RING,
              titleClassName,
            )}
          >
            <ChevronDown
              aria-hidden
              className={cn(
                "size-4 shrink-0 text-muted transition-transform",
                !open && "-rotate-90",
              )}
            />
            <span className="truncate" title={title}>
              {title}
            </span>
          </button>
        </Heading>
        {summary ? <div className="min-w-0 text-xs text-muted">{summary}</div> : null}
        {actions ? <div className="ml-auto flex shrink-0 items-center gap-1">{actions}</div> : null}
      </div>
      {open ? (
        <div id={contentId} className="min-w-0">
          {children}
        </div>
      ) : null}
    </Block>
  );
}
