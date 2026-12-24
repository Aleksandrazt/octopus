import { SearchX, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

import { Button } from "./Button";

interface EmptyStateProps {
  readonly icon: LucideIcon;
  /** Что здесь появится и как это добавить */
  readonly children: ReactNode;
  /** Кнопка первого действия, например «Добавить» */
  readonly action?: ReactNode;
  readonly className?: string;
}

/**
 * Пустой список внутри страницы: приглушённая карточка, значок, пояснение и кнопка.
 * Для пустой области на всю высоту или ошибки загрузки есть StatePanel
 */
export function EmptyState({ icon: Icon, children, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-4 rounded-xl border border-line/60 bg-panel/40 px-6 py-14 text-center",
        className,
      )}
    >
      <span className="inline-flex size-14 items-center justify-center rounded-2xl bg-raised/60 text-muted">
        <Icon className="size-7" />
      </span>
      <div className="max-w-sm text-sm text-muted">{children}</div>
      {action}
    </div>
  );
}

interface NoResultsProps {
  /** Сбрасывает поиск и фильтры, после чего список снова полный */
  readonly onReset: () => void;
  readonly className?: string;
}

/**
 * Список пуст из-за поиска или фильтров, а не потому, что в разделе нет записей.
 * Вместо призыва добавить запись предлагает сбросить условия
 */
export function NoResults({ onReset, className }: NoResultsProps) {
  return (
    <EmptyState
      icon={SearchX}
      className={className}
      action={<Button onClick={onReset}>Сбросить поиск и фильтры</Button>}
    >
      Ничего не нашлось. Попробуй другие слова или сними фильтры.
    </EmptyState>
  );
}
