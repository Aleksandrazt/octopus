import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/cn";

const PADDINGS = {
  none: "",
  sm: "p-3",
  md: "p-4",
  lg: "p-6",
} as const;

const SURFACE = "rounded-xl border border-line bg-panel shadow-sm shadow-black/20";

interface CardProps extends ComponentProps<"div"> {
  readonly padding?: keyof typeof PADDINGS;
  /** Подсветка при наведении для карточек-ссылок и карточек, которые открываются кликом */
  readonly interactive?: boolean;
}

/** Карточка на панели: рамка, скругление и фон панели одинаковые во всех разделах */
export function Card({ padding = "md", interactive = false, className, ...props }: CardProps) {
  return (
    <div
      className={cn(
        SURFACE,
        PADDINGS[padding],
        interactive && "transition hover:border-faint hover:bg-raised active:scale-[0.99]",
        className,
      )}
      {...props}
    />
  );
}

interface CardSectionProps {
  readonly title: string;
  /** Пояснение под заголовком */
  readonly description?: ReactNode;
  /** Кнопки справа от заголовка */
  readonly actions?: ReactNode;
  readonly className?: string;
  readonly children?: ReactNode;
}

/**
 * Карточка-раздел страницы настроек: заголовок, пояснение, кнопки и содержимое.
 * Заголовок становится именем области, поэтому тесты и диктор находят её по названию
 */
export function CardSection({
  title,
  description,
  actions,
  className,
  children,
}: CardSectionProps) {
  return (
    <section aria-label={title} className={cn(SURFACE, "flex flex-col gap-3 p-4", className)}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="text-base font-semibold text-ink">{title}</h2>
          {description ? <div className="text-sm text-muted">{description}</div> : null}
        </div>
        {actions ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>
      {children}
    </section>
  );
}
