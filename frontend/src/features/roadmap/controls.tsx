import { ArrowDown, ArrowUp, Pencil, Plus } from "lucide-react";
import {
  useImperativeHandle,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";

import { Button, IconButton } from "@/components/ui/Button";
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
  /** Своя кнопка с карандашом; без неё правку открывают двойной клик или ref.edit() */
  readonly editButton?: boolean;
  readonly ref?: Ref<EditableTextHandle>;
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
}: EditableTextProps) {
  const [draft, setDraft] = useState<string | null>(null);
  useImperativeHandle(ref, () => ({ edit: () => setDraft(value) }), [value]);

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
          className="size-6 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100"
        >
          <Pencil className="size-3.5" />
        </IconButton>
      ) : null}
    </span>
  );
}

interface AddFormProps {
  readonly label: string;
  readonly placeholder: string;
  readonly onAdd: (value: string) => Promise<unknown>;
  readonly className?: string;
}

/** Поле с кнопкой «Добавить»; после успешного добавления поле очищается */
export function AddForm({ label, placeholder, onAdd, className }: AddFormProps) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const text = value.trim();
    if (!text) return;
    setBusy(true);
    try {
      await onAdd(text);
      setValue("");
    } catch {
      // Ошибку показывает мутация, введённый текст остаётся для повтора
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className={cn("flex gap-2", className)}>
      <Input
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <Button type="submit" disabled={busy || !value.trim()}>
        <Plus className="size-4" />
        Добавить
      </Button>
    </form>
  );
}

interface MoveButtonsProps {
  /** Что двигаем, для подписи кнопок */
  readonly name: string;
  readonly index: number;
  readonly count: number;
  readonly onMove: (position: number) => void;
}

/** Кнопки «выше» и «ниже» для перестановки среди соседей */
export function MoveButtons({ name, index, count, onMove }: MoveButtonsProps) {
  return (
    <>
      <IconButton
        label={`Поднять: ${name}`}
        disabled={index <= 0}
        onClick={() => onMove(index - 1)}
        className="size-7"
      >
        <ArrowUp className="size-3.5" />
      </IconButton>
      <IconButton
        label={`Опустить: ${name}`}
        disabled={index >= count - 1}
        onClick={() => onMove(index + 1)}
        className="size-7"
      >
        <ArrowDown className="size-3.5" />
      </IconButton>
    </>
  );
}
