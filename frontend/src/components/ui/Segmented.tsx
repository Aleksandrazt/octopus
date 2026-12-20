import type { KeyboardEvent } from "react";

import { cn } from "@/lib/cn";
import { wrapIndex } from "@/lib/wrapIndex";

import { FOCUS_RING } from "./styles";

/** Стрелки, которые выбирают соседний вариант, как в группе радиокнопок */
const ARROW_STEPS: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowUp: -1,
  ArrowRight: 1,
  ArrowDown: 1,
};

interface SegmentedProps<T extends string | number> {
  readonly label: string;
  readonly value: T;
  readonly options: ReadonlyArray<{ readonly value: T; readonly label: string }>;
  readonly onChange: (value: T) => void;
  readonly className?: string;
}

/**
 * Переключатель из нескольких вариантов: один выбран, остальные приглушены. Как у группы
 * радиокнопок, Tab попадает только на выбранный вариант, а стрелки выбирают соседний
 */
export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  className,
}: SegmentedProps<T>) {
  const selected = options.findIndex((option) => option.value === value);
  // Если значение не из списка, в группу всё равно можно попасть с клавиатуры
  const focusable = Math.max(selected, 0);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = ARROW_STEPS[event.key];
    const next =
      step === undefined ? undefined : options[wrapIndex(focusable + step, options.length)];
    if (!next) {
      return;
    }
    event.preventDefault();
    onChange(next.value);
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=radio]");
    buttons[options.indexOf(next)]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn("inline-flex rounded-lg border border-line bg-canvas p-0.5", className)}
      onKeyDown={handleKeyDown}
    >
      {options.map((option, index) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          tabIndex={index === focusable ? 0 : -1}
          onClick={() => onChange(option.value)}
          className={cn(
            "h-7 flex-1 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors",
            FOCUS_RING,
            value === option.value ? "bg-raised text-ink shadow" : "text-muted hover:text-ink",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
