import { useId, type ComponentProps, type ReactNode } from "react";

import { isOneOf } from "@/lib/choices";
import { cn } from "@/lib/cn";

const CONTROL =
  "w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink placeholder:text-faint " +
  "focus:border-accent focus:ring-1 focus:ring-accent focus:outline-none " +
  "aria-invalid:border-danger/70";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(CONTROL, "h-8", className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn(CONTROL, "min-h-20 resize-y", className)} {...props} />;
}

export function Select({ className, ...props }: ComponentProps<"select">) {
  return <select className={cn(CONTROL, "h-8", className)} {...props} />;
}

interface ChoiceSelectProps<T extends string> extends Omit<
  ComponentProps<"select">,
  "value" | "onChange"
> {
  /** Значения на выбор в порядке показа */
  readonly choices: ReadonlyArray<T>;
  /** Подпись значения в списке */
  readonly label: (choice: T) => string;
  /** Текущее значение; может быть вне choices, если его показывает дополнительный option */
  readonly value: string;
  /** Выбранное значение из choices; строки вне списка сюда не попадают */
  readonly onChoose: (choice: T) => void;
}

/**
 * Список выбора из набора значений: отдаёт выбранное значение с его типом, проверив
 * его по choices. Дополнительные option, например недоступный статус, передаются детьми
 */
export function ChoiceSelect<T extends string>({
  choices,
  label,
  onChoose,
  children,
  ...props
}: ChoiceSelectProps<T>) {
  return (
    <Select
      {...props}
      onChange={(event) => {
        const { value } = event.target;
        if (isOneOf(choices, value)) {
          onChoose(value);
        }
      }}
    >
      {choices.map((choice) => (
        <option key={choice} value={choice}>
          {label(choice)}
        </option>
      ))}
      {children}
    </Select>
  );
}

/**
 * Ошибка «обязательное поле не заполнено»: поле краснеет без всплывающего текста,
 * потому что звёздочка у подписи уже говорит, что делать
 */
export const REQUIRED = "Обязательное поле";

/** Атрибуты, которые связывают поле с подписью, подсказкой и ошибкой */
export interface ControlProps {
  readonly id: string;
  readonly "aria-describedby": string | undefined;
  readonly "aria-invalid": boolean;
  readonly "aria-required": boolean | undefined;
}

interface FieldMessageProps {
  readonly id: string;
  readonly error?: boolean;
  readonly children: string;
}

/**
 * Подсказка или ошибка поля всплывает поверх формы при наведении и фокусе.
 * Остаётся в разметке для экранного диктора, поэтому форма не меняет высоту.
 * Родитель должен быть с классами relative и group
 */
export function FieldMessage({ id, error = false, children }: FieldMessageProps) {
  return (
    <span
      id={id}
      role={error ? "alert" : undefined}
      className={cn(
        "pointer-events-none absolute top-full left-0 z-20 mt-1 max-w-full rounded-md border px-2 py-1",
        "text-xs opacity-0 shadow-lg transition-opacity",
        "group-focus-within:opacity-100 group-hover:opacity-100",
        error ? "border-danger/40 bg-canvas text-danger" : "border-line bg-raised text-muted",
      )}
    >
      {children}
    </span>
  );
}

interface FieldProps {
  readonly label: string;
  /** Звёздочка у подписи с самого начала, а не только после ошибки */
  readonly required?: boolean;
  /** REQUIRED подсвечивает поле без всплывающего текста */
  readonly error?: string;
  readonly hint?: string;
  /** Место поля в сетке формы, например на всю строку */
  readonly className?: string;
  /** Получает атрибуты для поля; для группы кнопок — ещё и id подписи */
  readonly children: (control: ControlProps, labelId: string) => ReactNode;
}

/**
 * Подпись, поле, подсказка и ошибка формы. Ошибка подсвечивает поле красным, а её
 * текст и подсказка всплывают при наведении и фокусе, не сдвигая соседние поля.
 * Подпись связана с полем через htmlFor, подсказка и ошибка — через aria-describedby
 */
export function Field({ label, required, error, hint, className, children }: FieldProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const messageId = `${id}-message`;
  const invalid = error !== undefined;
  // У незаполненного поля нет текста ошибки, тогда остаётся обычная подсказка
  const message = error === REQUIRED ? hint : (error ?? hint);
  const control: ControlProps = {
    id,
    "aria-describedby": message ? messageId : undefined,
    "aria-invalid": invalid,
    "aria-required": required || undefined,
  };
  return (
    <div className={cn("group relative flex flex-col gap-1.5", className)}>
      {/* Звёздочка вне label, чтобы имя поля оставалось без неё */}
      <span className="flex gap-0.5 text-xs font-medium">
        <label id={labelId} htmlFor={id} className="text-muted">
          {label}
        </label>
        {required ? (
          <span aria-hidden className="text-danger">
            *
          </span>
        ) : null}
      </span>
      {children(control, labelId)}
      {message ? (
        <FieldMessage id={messageId} error={message === error}>
          {message}
        </FieldMessage>
      ) : null}
    </div>
  );
}
