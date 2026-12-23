import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { cn } from "@/lib/cn";

import { Button } from "./Button";

/** С какой ширины экрана колонка стоит сбоку и кнопка не нужна */
const SIDE_FROM = {
  md: { button: "md:hidden", content: "md:block md:pt-0" },
  lg: { button: "lg:hidden", content: "lg:block lg:pt-0" },
} as const;

interface SideFiltersProps {
  /** Что под кнопкой: «Папки и теги» */
  readonly label: string;
  readonly sideFrom: keyof typeof SIDE_FROM;
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * Боковая колонка отбора. На узком экране она стоит над списком и прячется под кнопку,
 * чтобы сами записи были видны сразу
 */
export function SideFilters({ label, sideFrom, className, children }: SideFiltersProps) {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  const { button, content } = SIDE_FROM[sideFrom];
  return (
    <div className={cn("min-w-0", className)}>
      <Button
        aria-expanded={open}
        aria-controls={contentId}
        className={cn("w-full justify-start", button)}
        onClick={() => setOpen(!open)}
      >
        <SlidersHorizontal className="size-4 text-muted" />
        {label}
        <ChevronDown
          aria-hidden
          className={cn("ml-auto size-4 text-muted transition-transform", open && "rotate-180")}
        />
      </Button>
      <div id={contentId} className={cn("pt-3", !open && "hidden", content)}>
        {children}
      </div>
    </div>
  );
}
