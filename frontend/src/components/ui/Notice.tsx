import { CircleAlert, Info, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

const TONES = {
  neutral: { icon: "text-faint bg-raised", title: "text-ink" },
  error: { icon: "text-red-300 bg-red-500/10", title: "text-ink" },
} as const;

type Tone = keyof typeof TONES;

interface StatePanelProps {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly children?: ReactNode;
  /** Кнопка или ссылка под текстом */
  readonly action?: ReactNode;
  readonly tone?: Tone;
  readonly className?: string;
}

/** Пустое состояние или ошибка на всю область: значок, заголовок, пояснение и действие */
export function StatePanel({
  icon: Icon,
  title,
  children,
  action,
  tone = "neutral",
  className,
}: StatePanelProps) {
  return (
    <div
      role={tone === "error" ? "alert" : undefined}
      className={cn(
        "flex h-full flex-col items-center justify-center gap-3 p-6 text-center",
        className,
      )}
    >
      <span
        className={cn(
          "inline-flex size-12 items-center justify-center rounded-xl",
          TONES[tone].icon,
        )}
      >
        <Icon className="size-6" />
      </span>
      <div className="flex max-w-sm flex-col gap-1">
        <p className={cn("font-medium", TONES[tone].title)}>{title}</p>
        {children ? <div className="text-sm text-muted">{children}</div> : null}
      </div>
      {action}
    </div>
  );
}

const INLINE_TONES = {
  error: { box: "border-red-500/25 bg-red-500/5", icon: CircleAlert, iconTone: "text-red-300" },
  info: { box: "border-line bg-raised/50", icon: Info, iconTone: "text-sky-300" },
} as const;

interface InlineNoticeProps {
  readonly title?: string;
  readonly children: ReactNode;
  readonly action?: ReactNode;
  /** error — сбой; info — чего-то не хватает, но работать можно */
  readonly tone?: keyof typeof INLINE_TONES;
  readonly className?: string;
}

/** Сообщение внутри формы или карточки: плашка со значком, не ломающая раскладку */
export function InlineNotice({
  title,
  children,
  action,
  tone = "error",
  className,
}: InlineNoticeProps) {
  const { box, icon: Icon, iconTone } = INLINE_TONES[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm",
        box,
        className,
      )}
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", iconTone)} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {title ? <p className="font-medium text-ink">{title}</p> : null}
        <div className="text-muted">{children}</div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
