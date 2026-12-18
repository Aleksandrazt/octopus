import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

/** Виды заголовка: страница раздела, заголовок в шапке рабочей области, зал музея */
const TITLE_STYLES = {
  page: "text-2xl font-bold tracking-tight",
  compact: "text-lg font-semibold",
  gallery: "font-serif text-2xl font-bold",
} as const;

interface PageTitleProps {
  readonly children: ReactNode;
  readonly variant?: keyof typeof TITLE_STYLES;
  readonly className?: string;
}

/** Заголовок страницы h1: один размер и начертание во всех разделах */
export function PageTitle({ children, variant = "page", className }: PageTitleProps) {
  return <h1 className={cn(TITLE_STYLES[variant], className)}>{children}</h1>;
}
