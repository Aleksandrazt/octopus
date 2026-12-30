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
  // Ровные заливки без рамок, как в iOS: действия различаются цветом, а не обводкой
  primary: "bg-accent text-on-accent hover:brightness-110",
  secondary: "bg-raised/70 text-ink hover:bg-raised",
  ghost: "text-muted hover:bg-raised hover:text-ink",
  danger: "bg-danger/15 text-danger hover:bg-danger/25",
} as const;

/** sm — кнопки внутри строк и карточек, md — шапки, формы и окна */
const SIZES = {
  sm: "h-7 gap-1 rounded-md px-2.5 text-xs",
  md: "h-9 gap-1.5 rounded-lg px-4 text-sm",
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
  "z-50 rounded-xl border border-line bg-panel/90 p-1.5 text-sm shadow-2xl shadow-black/50 " +
  "backdrop-blur-xl data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in";

/** Нажатие слегка сжимает элемент, как в iOS */
const PRESS = "transition duration-150 active:scale-[0.97]";

/** Дорожка переключателя: общая подложка вкладок и вариантов */
export const TAB_TRACK_CLASS =
  "scroll-strip flex max-w-full shrink-0 items-center gap-0.5 rounded-lg bg-raised/40 p-0.5";

/** Строка фильтров, которую листают вбок; поля дают место рамке фокуса, иначе её срезает прокрутка */
export const CHIP_STRIP_CLASS = "scroll-strip -m-1 flex items-center gap-1.5 p-1";

/** Вкладка на дорожке: выбранная приподнята, остальные приглушены */
export function tabClassName(active: boolean, className?: string) {
  return cn(
    "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-3 text-sm whitespace-nowrap transition-colors",
    FOCUS_RING,
    "focus-visible:ring-inset",
    active
      ? "bg-raised font-medium text-ink shadow-sm shadow-black/30"
      : "text-muted hover:text-ink",
    className,
  );
}

/** Кнопка-вариант в форме: приоритет, пропорции, оценка; выбранная подкрашена, без обводки */
export function optionClassName(active: boolean, className?: string) {
  return cn(
    "inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-3 text-sm",
    PRESS,
    FOCUS_RING,
    active
      ? "bg-accent/25 font-medium text-ink"
      : "bg-raised/70 text-muted hover:bg-raised hover:text-ink",
    className,
  );
}

/**
 * Кнопка или список выбора в строке отбора FilterBar. Ширина постоянная, чтобы выбранное
 * не раздвигало соседей; если отбор действует, подпись подкрашена
 */
export function filterControlClassName(active: boolean) {
  return cn(
    "w-auto min-w-0 flex-1 basis-32 bg-raised/50 font-normal @2xl:w-40 @2xl:flex-none",
    active ? "text-accent" : "text-muted hover:text-ink",
  );
}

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
    "inline-flex items-center justify-center font-medium whitespace-nowrap",
    PRESS,
    "disabled:pointer-events-none disabled:opacity-50",
    FOCUS_RING,
    SIZES[size],
    VARIANTS[variant],
    className,
  );
}

/** Классы квадратной кнопки со значком, в том числе для ссылок «назад» */
export function iconButtonClassName({ variant = "ghost", size = "md", className }: ButtonLook) {
  return cn(
    "inline-flex shrink-0 items-center justify-center rounded-md",
    PRESS,
    "disabled:pointer-events-none disabled:opacity-50",
    FOCUS_RING,
    ICON_SIZES[size],
    VARIANTS[variant],
    className,
  );
}
