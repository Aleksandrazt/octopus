import { FolderOpen } from "lucide-react";
import { useId, useRef, type ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

import { IMAGE_TYPES } from "./images";

/** Кнопка выбора файла с диска */
export function OpenFileButton({
  onFiles,
  label = "Открыть файл",
  accept = IMAGE_TYPES.join(","),
  variant = "secondary",
  multiple = false,
}: {
  readonly onFiles: (files: File[]) => void;
  readonly label?: string;
  readonly accept?: string;
  readonly variant?: "primary" | "secondary";
  /** Можно выбрать сразу несколько файлов */
  readonly multiple?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button variant={variant} onClick={() => input.current?.click()}>
        <FolderOpen className="size-4" />
        {label}
      </Button>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        hidden
        aria-label={label}
        onChange={(event) => {
          onFiles(Array.from(event.target.files ?? []));
          event.target.value = "";
        }}
      />
    </>
  );
}

export function Kbd({ children }: { readonly children: string }) {
  return (
    <kbd className="rounded border border-line bg-raised px-1.5 py-0.5 font-mono text-[11px] text-ink">
      {children}
    </kbd>
  );
}

interface SegmentedProps<T extends string | number> {
  readonly label: string;
  readonly value: T;
  readonly options: ReadonlyArray<{ readonly value: T; readonly label: string }>;
  readonly onChange: (value: T) => void;
  readonly className?: string;
}

/** Переключатель из нескольких вариантов */
export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  className,
}: SegmentedProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn("inline-flex rounded-lg border border-line bg-canvas p-0.5", className)}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "h-7 flex-1 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors",
            value === option.value ? "bg-raised text-ink shadow" : "text-muted hover:text-ink",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

interface SwitchProps {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly label: string;
  readonly hint?: ReactNode;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
}

/** Переключатель «включено — выключено» с подписью и пояснением */
export function Switch({ checked, onChange, label, hint, icon, disabled }: SwitchProps) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-lg border border-line bg-canvas/60 p-3 transition-colors hover:bg-raised/60",
        checked && "border-accent/50 bg-accent/5",
        disabled && "pointer-events-none opacity-50",
      )}
    >
      {icon ? <span className="mt-0.5 text-muted">{icon}</span> : null}
      <span className="min-w-0 flex-1">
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
          "relative mt-0.5 h-5 w-9 shrink-0 rounded-full bg-line transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent",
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

interface SliderProps {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly onChange: (value: number) => void;
  /** Значение по двойному щелчку */
  readonly resetTo?: number;
  readonly format?: (value: number) => string;
}

/**
 * Ползунок с подписью и значением. Двусторонний (от минуса к плюсу) закрашивается от нуля,
 * двойной щелчок возвращает значение по умолчанию
 */
export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  resetTo = 0,
  format = (current) => (current > 0 && min < 0 ? `+${current}` : String(current)),
}: SliderProps) {
  const id = useId();
  const percent = (current: number) => ((current - min) / (max - min)) * 100;
  const origin = percent(min < 0 ? 0 : min);
  const position = percent(value);
  const fillStart = Math.min(origin, position);
  const fillWidth = Math.abs(position - origin);
  return (
    <div className="group flex flex-col gap-1" onDoubleClick={() => onChange(resetTo)}>
      <div className="flex items-center justify-between text-xs">
        <label htmlFor={id} className={cn("text-muted", value !== resetTo && "text-ink")}>
          {label}
        </label>
        <span className={cn("font-mono tabular-nums text-faint", value !== resetTo && "text-ink")}>
          {format(value)}
        </span>
      </div>
      <div className="relative h-4">
        <div className="absolute top-1/2 h-1 w-full -translate-y-1/2 rounded-full bg-line" />
        <div
          className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-ink/80"
          style={{ left: `${fillStart}%`, width: `${fillWidth}%` }}
        />
        {min < 0 ? (
          <div
            className="absolute top-1/2 h-2.5 w-px -translate-y-1/2 bg-faint"
            style={{ left: `${origin}%` }}
          />
        ) : null}
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
          className="slider-thumb absolute inset-0 w-full cursor-pointer appearance-none bg-transparent"
        />
      </div>
    </div>
  );
}
