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

interface LoadingNoteProps {
  readonly className?: string;
}

/** Строка «Загрузка…» на месте списка или записи, пока данные не пришли */
export function LoadingNote({ className }: LoadingNoteProps) {
  return (
    <p className={cn("flex items-center gap-2 text-sm text-muted", className)}>
      <LoaderCircle aria-hidden className="size-4 animate-spin text-faint" />
      Загрузка…
    </p>
  );
}
