import { Pencil } from "lucide-react";
import { useImperativeHandle, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";

import { IconButton } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { cn } from "@/lib/cn";

/** Код в обратных кавычках показывается моноширинным шрифтом */
export function InlineCode({ text }: { readonly text: string }): ReactNode {
  return text.split("`").map((piece, index) =>
    index % 2 ? (
      <code key={index} className="rounded bg-raised px-1 font-mono text-[0.85em]">
        {piece}
      </code>
    ) : (
      piece
    ),
  );
}

/** Открыть правку извне, например кнопкой в панели действий строки */
export interface EditableTextHandle {
  readonly edit: () => void;
}

interface EditableTextProps {
  readonly value: string;
  /** Подпись поля и кнопки правки для экранного диктора */
  readonly label: string;
  readonly onSave: (value: string) => void;
  readonly className?: string;
  readonly children?: ReactNode;
  /**
   * Своя кнопка с карандашом: true — при наведении на строку, "always" — видна всегда,
   * false — правку открывают двойной клик или ref.edit()
   */
  readonly editButton?: boolean | "always";
  readonly ref?: Ref<EditableTextHandle>;
  /** Сообщает, открыто ли поле правки, например чтобы спрятать панель действий строки */
  readonly onEditingChange?: (editing: boolean) => void;
}

/**
 * Текст, который правится на месте: кнопка с карандашом или двойной клик открывают поле,
 * Enter и уход из поля сохраняют, Esc отменяет. Пустое или прежнее значение не сохраняется
 */
export function EditableText({
  value,
  label,
  onSave,
  className,
  children,
  editButton = true,
  ref,
  onEditingChange,
}: EditableTextProps) {
  const [draft, setDraftState] = useState<string | null>(null);
  const setDraft = (next: string | null) => {
    setDraftState(next);
    onEditingChange?.(next !== null);
  };
  useImperativeHandle(ref, () => ({ edit: () => setDraft(value) }));

  function finish() {
    const next = draft?.trim();
    setDraft(null);
    if (next && next !== value) {
      onSave(next);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      finish();
    } else if (event.key === "Escape") {
      event.preventDefault();
      setDraft(null);
    }
  }

  if (draft !== null) {
    return (
      <Input
        autoFocus
        data-handles-escape
        aria-label={label}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={finish}
        onKeyDown={onKeyDown}
        className={cn("min-w-0 flex-1", className)}
      />
    );
  }
  return (
    <span className={cn("flex min-w-0 flex-1 items-start gap-1", className)}>
      <span className="min-w-0 flex-1" onDoubleClick={() => setDraft(value)}>
        {children ?? value}
      </span>
      {editButton ? (
        <IconButton
          label={`Изменить: ${label}`}
          onClick={() => setDraft(value)}
          className={cn(
            "size-6",
            editButton !== "always" &&
              "opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100",
          )}
        >
          <Pencil className="size-3.5" />
        </IconButton>
      ) : null}
    </span>
  );
}
