import type { ComponentProps } from "react";

import {
  buttonClassName,
  iconButtonClassName,
  type ButtonSize,
  type ButtonVariant,
} from "./styles";

interface ButtonProps extends ComponentProps<"button"> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
}

export function Button({
  variant = "secondary",
  size = "md",
  className,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button type={type} className={buttonClassName({ variant, size, className })} {...props} />
  );
}

interface IconButtonProps extends ComponentProps<"button"> {
  /** Подпись для подсказки и экранного диктора */
  readonly label: string;
  /** По умолчанию тихая; с рамкой или заливкой — для действий в шапках и панелях */
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
}

export function IconButton({
  label,
  variant = "ghost",
  size = "md",
  className,
  type = "button",
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={iconButtonClassName({ variant, size, className })}
      {...props}
    />
  );
}
