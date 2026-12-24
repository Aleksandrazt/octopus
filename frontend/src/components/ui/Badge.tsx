import type { ComponentProps } from "react";

import { cn } from "@/lib/cn";

import { FOCUS_RING, TONES, type Tone } from "./styles";

const PILL = "inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 text-xs";

interface BadgeProps extends ComponentProps<"span"> {
  readonly tone?: Tone;
}

/** Метка-таблетка: статус, тег, количество. Не нажимается — для нажатия есть Chip */
export function Badge({ tone = "neutral", className, ...props }: BadgeProps) {
  return <span className={cn(PILL, TONES[tone], className)} {...props} />;
}

interface ChipProps extends Omit<ComponentProps<"button">, "aria-pressed"> {
  /** Выбрана ли таблетка: фильтр включён, очередь отмечена */
  readonly pressed: boolean;
  /** Цвет выбранной таблетки; невыбранная всегда приглушённая */
  readonly tone?: Tone;
  /**
   * Таблетка ждёт ответа сервера: курсор ожидания вместо обычного. Сама таблетка при
   * этом недоступна, поэтому повторное нажатие не уходит вдогонку первому
   */
  readonly busy?: boolean;
  /** sm — отметки в карточке, md — фильтры над списком */
  readonly size?: keyof typeof CHIP_SIZES;
}

const CHIP_SIZES = {
  sm: "h-7 px-2.5 text-xs",
  md: "h-8 gap-1.5 px-3.5 text-sm",
} as const;

/**
 * Таблетка-переключатель для фильтров и отметок. Состояние передаётся через aria-pressed,
 * поэтому группу таких кнопок оборачивают в role="group" с подписью
 */
export function Chip({
  pressed,
  tone = "accent",
  size = "sm",
  busy = false,
  disabled,
  className,
  type = "button",
  ...props
}: ChipProps) {
  return (
    <button
      type={type}
      aria-pressed={pressed}
      aria-busy={busy || undefined}
      disabled={disabled ?? busy}
      className={cn(
        PILL,
        CHIP_SIZES[size],
        "shrink-0 whitespace-nowrap transition duration-150 active:scale-[0.97] disabled:opacity-60",
        busy && "cursor-wait",
        FOCUS_RING,
        pressed
          ? cn(
              TONES[tone],
              "border-transparent font-medium text-ink",
              tone === "accent" && "bg-accent/25",
            )
          : "border-transparent bg-raised/50 text-muted hover:bg-raised hover:text-ink",
        className,
      )}
      {...props}
    />
  );
}
