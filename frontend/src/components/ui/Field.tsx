import { useId, type ComponentProps, type ReactNode } from "react";

import { cn } from "@/lib/cn";

const CONTROL =
  "w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink placeholder:text-faint " +
  "focus:border-accent focus:ring-1 focus:ring-accent focus:outline-none " +
  "aria-invalid:border-red-400/70";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(CONTROL, "h-8", className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn(CONTROL, "min-h-20 resize-y", className)} {...props} />;
}

export function Select({ className, ...props }: ComponentProps<"select">) {
  return <select className={cn(CONTROL, "h-8", className)} {...props} />;
}

/** Атрибуты, которые связывают поле с подписью, подсказкой и ошибкой */
export interface ControlProps {
  readonly id: string;
  readonly "aria-describedby": string | undefined;
  readonly "aria-invalid": boolean;
}

interface FieldProps {
  readonly label: string;
  readonly error?: string;
  readonly hint?: string;
  /** Получает атрибуты для поля; для группы кнопок — ещё и id подписи */
  readonly children: (control: ControlProps, labelId: string) => ReactNode;
}

/**
 * Подпись, поле, подсказка и ошибка формы. Подпись связана с полем через htmlFor,
 * а подсказка и ошибка — через aria-describedby, поэтому имя поля остаётся коротким
 */
export function Field({ label, error, hint, children }: FieldProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const messageId = `${id}-message`;
  const message = error ?? hint;
  const control: ControlProps = {
    id,
    "aria-describedby": message ? messageId : undefined,
    "aria-invalid": Boolean(error),
  };
  return (
    <div className="flex flex-col gap-1.5">
      <label id={labelId} htmlFor={id} className="text-xs font-medium text-muted">
        {label}
      </label>
      {children(control, labelId)}
      {message ? (
        <span
          id={messageId}
          role={error ? "alert" : undefined}
          className={cn("text-xs", error ? "text-red-400" : "text-faint")}
        >
          {message}
        </span>
      ) : null}
    </div>
  );
}
