import { cn } from "@/lib/cn";

/*
 * Общие классы библиотеки. Лежат отдельно от компонентов, чтобы ими пользовались
 * не-кнопки (ссылки, подписи полей) и чтобы работала быстрая перезагрузка Vite
 */

/** Смысловые тона меток: цвет текста, фон и рамка из токенов темы */
export const TONES = {
  neutral: "border-line bg-raised text-muted",
  accent: "border-accent/60 bg-accent/15 text-ink",
  success: "border-success/30 bg-success/10 text-success",
  warning: "border-warning/30 bg-warning/10 text-warning",
  danger: "border-danger/30 bg-danger/10 text-danger",
  info: "border-info/30 bg-info/10 text-info",
} as const;

export type Tone = keyof typeof TONES;

const VARIANTS = {
  primary: "bg-accent text-on-accent hover:bg-accent/85",
  secondary: "border border-line bg-panel text-ink hover:bg-raised",
  ghost: "text-muted hover:bg-raised hover:text-ink",
  danger: "bg-danger-strong/90 text-white hover:bg-danger-strong",
} as const;

/** sm — кнопки внутри строк и карточек, md — шапки, формы и окна */
const SIZES = {
  sm: "h-7 gap-1 px-2 text-xs",
  md: "h-8 gap-1.5 px-3 text-sm",
} as const;

const ICON_SIZES = {
  sm: "size-6",
  md: "size-8",
} as const;

export type ButtonVariant = keyof typeof VARIANTS;
export type ButtonSize = keyof typeof SIZES;

export const FOCUS_RING =
  "focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none";

/** Всплывающее окно или меню Radix: панель с рамкой и тенью поверх страницы */
export const POPOVER_CLASS =
  "z-50 rounded-xl border border-line bg-panel p-1.5 text-sm shadow-2xl shadow-black/40";

/** Квадратная кнопка со значком, которая открывает всплывающее окно: подсвечена, пока оно открыто */
export const POPOVER_TRIGGER_CLASS = "data-[state=open]:bg-raised data-[state=open]:text-ink";

interface ButtonLook {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly className?: string;
}

/**
 * Классы кнопки для элементов, которые не являются button: ссылок NavLink и Link,
 * подписей файлового поля. Так ссылка «Сегодня» выглядит как основная кнопка
 */
export function buttonClassName({ variant = "secondary", size = "md", className }: ButtonLook) {
  return cn(
    "inline-flex items-center rounded-md font-medium transition-colors",
    "disabled:pointer-events-none disabled:opacity-50",
    FOCUS_RING,
    SIZES[size],
    VARIANTS[variant],
    className,
  );
}

/** Классы квадратной кнопки со значком, в том числе для ссылок «назад» */
export function iconButtonClassName({ size = "md", className }: Omit<ButtonLook, "variant">) {
  return cn(
    "inline-flex shrink-0 items-center justify-center rounded-md text-muted transition-colors",
    "hover:bg-raised hover:text-ink disabled:opacity-50",
    FOCUS_RING,
    ICON_SIZES[size],
    className,
  );
}
