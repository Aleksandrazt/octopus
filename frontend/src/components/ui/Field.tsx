import { useId, type ComponentProps, type ReactNode } from "react";

import { isOneOf } from "@/lib/choices";
import { cn } from "@/lib/cn";

const CONTROL =
  "w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink transition-colors placeholder:text-faint " +
  "hover:border-faint/60 focus:border-accent focus:ring-2 focus:ring-accent/30 focus:outline-none " +
  "aria-invalid:border-danger/70";

/** Список выбора выглядит как кнопка, которая открывает меню, а не как поле для текста */
const SELECT =
  "h-9 rounded-lg border-transparent bg-raised/70 hover:border-transparent hover:bg-raised";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(CONTROL, "h-9", className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn(CONTROL, "min-h-20 resize-y", className)} {...props} />;
}

export function Select({ className, ...props }: ComponentProps<"select">) {
  return <select className={cn(CONTROL, SELECT, className)} {...props} />;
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

/** Ошибка «обязательное поле не заполнено»: её текст виден под полем, как и у других ошибок */
export const REQUIRED = "Обязательное поле";

/** Атрибуты, которые связывают поле с подписью, подсказкой и ошибкой */
export interface ControlProps {
  readonly id: string;
  /** Имя поля — его подпись, даже если у поля есть плейсхолдер */
  readonly "aria-labelledby": string;
  readonly "aria-describedby": string | undefined;
  readonly "aria-invalid": boolean;
  readonly "aria-required": boolean | undefined;
}

interface FieldMessageProps {
  readonly id: string;
  readonly error?: boolean;
  readonly children: string;
}

const MESSAGE_STYLES = {
  // Ошибка видна всегда: человек не должен искать её наведением мыши, а на телефоне её
  // и не навести
  error: "text-xs text-danger",
  // Подсказка всплывает поверх формы при наведении и фокусе и не сдвигает соседние поля.
  // Родитель должен быть с классами relative и group
  hint: cn(
    "pointer-events-none absolute top-full left-0 z-20 mt-1 max-w-full rounded-md border px-2 py-1",
    "border-line bg-raised text-xs text-muted opacity-0 shadow-lg transition-opacity",
    "group-focus-within:opacity-100 group-hover:opacity-100",
  ),
} as const;

/**
 * Текст ошибки под полем или всплывающая подсказка. Обе остаются в разметке для
 * экранного диктора, ошибка ещё и объявляется им сразу через role="alert"
 */
export function FieldMessage({ id, error = false, children }: FieldMessageProps) {
  return (
    <span
      id={id}
      role={error ? "alert" : undefined}
      className={MESSAGE_STYLES[error ? "error" : "hint"]}
    >
      {children}
    </span>
  );
}

interface FieldProps {
  readonly label: string;
  /** Звёздочка у подписи с самого начала, а не только после ошибки */
  readonly required?: boolean;
  /** Текст ошибки под полем, например REQUIRED */
  readonly error?: string;
  readonly hint?: string;
  /** Место поля в сетке формы, например на всю строку */
  readonly className?: string;
  /** Получает атрибуты для поля; для группы кнопок — ещё и id подписи */
  readonly children: (control: ControlProps, labelId: string) => ReactNode;
}

/** id через пробел для aria-describedby; без единого id атрибута нет */
function describedBy(...ids: ReadonlyArray<string | undefined>): string | undefined {
  return ids.filter(Boolean).join(" ") || undefined;
}

/**
 * Подпись, поле, подсказка и ошибка формы. Ошибка подсвечивает поле красным, и её
 * текст виден под полем постоянно; подсказка всплывает при наведении и фокусе.
 * Подпись связана с полем через htmlFor, подсказка и ошибка — через aria-describedby
 */
export function Field({ label, required, error, hint, className, children }: FieldProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const control: ControlProps = {
    id,
    "aria-labelledby": labelId,
    // Сначала ошибка: диктор зачитывает её первой
    "aria-describedby": describedBy(errorId, hintId),
    "aria-invalid": error !== undefined,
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
      {error && errorId ? (
        <FieldMessage id={errorId} error>
          {error}
        </FieldMessage>
      ) : null}
      {hint && hintId ? <FieldMessage id={hintId}>{hint}</FieldMessage> : null}
    </div>
  );
}
