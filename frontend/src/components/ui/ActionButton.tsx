import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/cn";

import { Button } from "./Button";
import { Spinner } from "./Spinner";
import type { ButtonVariant } from "./styles";

/** С какой ширины экрана видна подпись; уже остаётся только значок */
const LABEL_FROM = {
  sm: "hidden sm:inline",
  lg: "hidden lg:inline",
} as const;

interface ActionButtonProps {
  readonly icon: LucideIcon;
  /** Полное название действия: подсказка и имя для экранного диктора */
  readonly label: string;
  /** Короткая подпись на кнопке, если название длинное */
  readonly text?: string;
  /** Подпись, пока действие выполняется: вместо значка крутится индикатор */
  readonly pendingLabel?: string;
  readonly pending?: boolean;
  readonly disabled?: boolean;
  readonly pressed?: boolean;
  readonly variant?: ButtonVariant;
  readonly labelFrom?: keyof typeof LABEL_FROM;
  readonly className?: string;
  readonly onClick: () => void;
}

/**
 * Действие в шапке раздела или страницы: значок и подпись. Все кнопки шапки собираются
 * из него, поэтому рядом не оказываются кнопка с текстом и безымянный значок
 */
export function ActionButton({
  icon: Icon,
  label,
  text = label,
  pendingLabel = label,
  pending = false,
  disabled = false,
  pressed,
  variant,
  labelFrom = "sm",
  className,
  onClick,
}: ActionButtonProps) {
  const name = pending ? pendingLabel : label;
  return (
    <Button
      variant={variant}
      aria-label={name}
      aria-pressed={pressed}
      title={name}
      disabled={disabled || pending}
      className={cn("shrink-0 aria-pressed:border-accent aria-pressed:bg-accent/15", className)}
      onClick={onClick}
    >
      {pending ? <Spinner label={pendingLabel} /> : <Icon className="size-4" />}
      <span className={LABEL_FROM[labelFrom]}>{text}</span>
    </Button>
  );
}
