import { Star } from "lucide-react";

import { cn } from "@/lib/cn";

import { IconButton } from "./Button";

/** Метка на первой картинке: её показывает карточка в списке */
export function CoverBadge() {
  return (
    <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">
      Обложка
    </span>
  );
}

const ICON_SIZES = { sm: "size-3", md: "size-3.5" } as const;

interface MakeCoverButtonProps {
  readonly onClick: () => void;
  readonly disabled?: boolean;
  /** Под размер соседних кнопок */
  readonly size?: keyof typeof ICON_SIZES;
  /** Поверх картинки — тёмная полупрозрачная кнопка, в панели под ней — обычная */
  readonly overlay?: boolean;
}

/** Сделать картинку обложкой: она переезжает в начало списка */
export function MakeCoverButton({
  onClick,
  disabled,
  size = "sm",
  overlay = true,
}: MakeCoverButtonProps) {
  return (
    <IconButton
      label="Сделать обложкой"
      size={size}
      className={cn(overlay && "bg-black/60 text-white")}
      disabled={disabled}
      onClick={onClick}
    >
      <Star className={ICON_SIZES[size]} />
    </IconButton>
  );
}
