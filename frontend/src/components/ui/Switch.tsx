import { useId, type ReactNode } from "react";

import { cn } from "@/lib/cn";

interface SwitchProps {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly label: string;
  readonly hint?: ReactNode;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
  /** Только сам переключатель: подпись видна при наведении и слышна экранному диктору */
  readonly compact?: boolean;
}

/** Переключатель «включено — выключено» с подписью и пояснением */
export function Switch({
  checked,
  onChange,
  label,
  hint,
  icon,
  disabled,
  compact = false,
}: SwitchProps) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      title={compact ? label : undefined}
      className={cn(
        "flex cursor-pointer items-start",
        !compact &&
          "gap-3 rounded-lg border border-line bg-canvas/60 p-3 transition-colors hover:bg-raised/60",
        !compact && checked && "border-accent/50 bg-accent/5",
        disabled && "pointer-events-none opacity-50",
      )}
    >
      {icon ? <span className="mt-0.5 text-muted">{icon}</span> : null}
      <span className={compact ? "sr-only" : "min-w-0 flex-1"}>
        <span className="block text-sm font-medium">{label}</span>
        {hint ? <span className="mt-0.5 block text-xs text-muted">{hint}</span> : null}
      </span>
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className={cn(
          "relative h-5 w-9 shrink-0 rounded-full bg-line transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent",
          !compact && "mt-0.5",
          checked && "bg-accent",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform",
            checked && "translate-x-4",
          )}
        />
      </span>
    </label>
  );
}
