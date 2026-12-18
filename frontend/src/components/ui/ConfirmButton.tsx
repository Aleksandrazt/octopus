import { useEffect, useState, type ReactNode } from "react";

import { IconButton } from "./Button";

/** Столько миллисекунд вторая кнопка ждёт подтверждения */
const ARMED_MS = 3000;

interface ConfirmButtonProps {
  /** Подпись кнопки, например «Удалить: Заметка» */
  readonly label: string;
  /** Подпись после первого нажатия */
  readonly confirmLabel?: string;
  readonly onConfirm: () => void;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * Кнопка действия без отдельного окна: первое нажатие взводит её, второе в течение трёх
 * секунд выполняет. Для удаления прямо из списка
 */
export function ConfirmButton({
  label,
  confirmLabel = "Нажми ещё раз, чтобы подтвердить",
  onConfirm,
  disabled,
  className,
  children,
}: ConfirmButtonProps) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), ARMED_MS);
    return () => window.clearTimeout(timer);
  }, [armed]);
  return (
    <IconButton
      size="sm"
      label={armed ? confirmLabel : label}
      disabled={disabled}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
        }
      }}
      className={armed ? "bg-red-500/20 text-red-300 opacity-100" : className}
    >
      {children}
    </IconButton>
  );
}
