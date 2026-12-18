import { LoaderCircle } from "lucide-react";

import { cn } from "@/lib/cn";

interface SpinnerProps {
  /** Подпись для экранного диктора, например «Загружаю задачи» */
  readonly label?: string;
  readonly className?: string;
}

/** Крутящийся значок загрузки; размер и цвет задаются className */
export function Spinner({ label = "Загрузка", className }: SpinnerProps) {
  return (
    <LoaderCircle
      role="status"
      aria-label={label}
      className={cn("size-4 animate-spin text-faint", className)}
    />
  );
}
