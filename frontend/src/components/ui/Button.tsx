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

/**
 * Значок без рамки: строки, карточки и панели инструментов. Рамка и заливка бывают только
 * у кнопок с подписью, поэтому варианта у значка нет
 */
interface IconButtonProps extends ComponentProps<"button"> {
  /** Подпись для подсказки и экранного диктора */
  readonly label: string;
  readonly size?: ButtonSize;
}

export function IconButton({
  label,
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
      className={iconButtonClassName({ size, className })}
      {...props}
    />
  );
}
