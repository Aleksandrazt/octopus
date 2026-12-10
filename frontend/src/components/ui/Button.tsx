import type { ComponentProps } from "react";

import { cn } from "@/lib/cn";

const VARIANTS = {
  primary: "bg-accent text-white hover:bg-accent/85",
  secondary: "border border-line bg-panel text-ink hover:bg-raised",
  ghost: "text-muted hover:bg-raised hover:text-ink",
  danger: "bg-red-600/90 text-white hover:bg-red-600",
} as const;

export type ButtonVariant = keyof typeof VARIANTS;

const FOCUS_RING = "focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none";

interface ButtonProps extends ComponentProps<"button"> {
  readonly variant?: ButtonVariant;
}

export function Button({
  variant = "secondary",
  className,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors",
        "disabled:pointer-events-none disabled:opacity-50",
        FOCUS_RING,
        VARIANTS[variant],
        className,
      )}
      {...props}
    />
  );
}

interface IconButtonProps extends ComponentProps<"button"> {
  /** Подпись для подсказки и экранного диктора */
  readonly label: string;
}

export function IconButton({ label, className, type = "button", ...props }: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted transition-colors",
        "hover:bg-raised hover:text-ink disabled:opacity-50",
        FOCUS_RING,
        className,
      )}
      {...props}
    />
  );
}
