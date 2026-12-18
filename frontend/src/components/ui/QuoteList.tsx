import { BookHeart, BookPlus, Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button, IconButton } from "@/components/ui/Button";
import { Field, Input, Textarea } from "@/components/ui/Field";
import { copyText } from "@/lib/clipboard";
import { errorText } from "@/lib/errors";
import { ignoreHandled } from "@/lib/promises";

/** Совпадает с лимитами сервисов: длина цитаты и её источника */
const QUOTE_LIMIT = 5000;
const SOURCE_LIMIT = 300;

export interface QuoteDraft {
  readonly text: string;
  readonly source: string | null;
}

export interface QuoteItem extends QuoteDraft {
  readonly id: string;
  /** Запись дневника с цитатой, если цитату туда уже отправили */
  readonly diaryEntryId?: string | null;
}

interface QuoteListProps {
  readonly quotes: ReadonlyArray<QuoteItem>;
  readonly onAdd: (draft: QuoteDraft) => Promise<unknown>;
  readonly onUpdate: (id: string, draft: QuoteDraft) => Promise<unknown>;
  readonly onRemove: (id: string) => Promise<unknown>;
  /** Отправить цитату в дневник отдельной записью; без обработчика кнопки нет */
  readonly onSendToDiary?: (id: string) => Promise<unknown>;
  /** Подсказка под пустым списком */
  readonly emptyText: string;
  /** Подсказка в поле источника: «Автор, книга, серия» или «Персонаж, глава, таймкод» */
  readonly sourcePlaceholder?: string;
}

/** Цитаты с источником: добавить, поправить, скопировать и удалить */
export function QuoteList({
  quotes,
  onAdd,
  onUpdate,
  onRemove,
  onSendToDiary,
  emptyText,
  sourcePlaceholder = "Автор, книга, серия",
}: QuoteListProps) {
  return (
    <div className="flex flex-col gap-4">
      <QuoteForm submitLabel="Добавить цитату" placeholder={sourcePlaceholder} onSubmit={onAdd} />
      {quotes.length ? (
        <ul className="flex flex-col gap-2">
          {quotes.map((quote, index) => (
            <QuoteRow
              key={quote.id}
              quote={quote}
              name={`Цитата ${index + 1}`}
              placeholder={sourcePlaceholder}
              onUpdate={(draft) => onUpdate(quote.id, draft)}
              onRemove={() => onRemove(quote.id)}
              onSendToDiary={onSendToDiary ? () => onSendToDiary(quote.id) : undefined}
            />
          ))}
        </ul>
      ) : (
        <p className="rounded-xl border border-dashed border-line px-6 py-8 text-center text-sm text-muted">
          {emptyText}
        </p>
      )}
    </div>
  );
}

interface QuoteFormProps {
  readonly initial?: QuoteDraft;
  readonly submitLabel: string;
  readonly placeholder: string;
  readonly onSubmit: (draft: QuoteDraft) => Promise<unknown>;
  readonly onCancel?: () => void;
}

function QuoteForm({ initial, submitLabel, placeholder, onSubmit, onCancel }: QuoteFormProps) {
  const [text, setText] = useState(initial?.text ?? "");
  const [source, setSource] = useState(initial?.source ?? "");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      await onSubmit({ text: text.trim(), source: source.trim() || null });
      if (!initial) {
        setText("");
        setSource("");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-2 rounded-xl border border-line bg-panel p-3"
      onSubmit={(event) => {
        // Форма может стоять рядом с формой позиции: отправка не должна всплывать к ней
        event.preventDefault();
        event.stopPropagation();
        // Ошибку сохранения показывает мутация раздела, переданная в onSubmit
        ignoreHandled(submit());
      }}
    >
      <Field label="Цитата">
        {(props) => (
          <Textarea
            {...props}
            value={text}
            maxLength={QUOTE_LIMIT}
            onChange={(event) => setText(event.target.value)}
          />
        )}
      </Field>
      <Field label="Источник">
        {(props) => (
          <Input
            {...props}
            placeholder={placeholder}
            value={source}
            maxLength={SOURCE_LIMIT}
            onChange={(event) => setSource(event.target.value)}
          />
        )}
      </Field>
      <div className="flex justify-end gap-2">
        {onCancel ? <Button onClick={onCancel}>Отмена</Button> : null}
        <Button type="submit" variant="primary" disabled={busy || !text.trim()}>
          {initial ? null : <Plus className="size-4" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

function quoteText(quote: QuoteDraft): string {
  return quote.source ? `«${quote.text}»\n— ${quote.source}` : `«${quote.text}»`;
}

interface QuoteRowProps {
  readonly quote: QuoteItem;
  readonly name: string;
  readonly placeholder: string;
  readonly onUpdate: (draft: QuoteDraft) => Promise<unknown>;
  readonly onRemove: () => Promise<unknown>;
  readonly onSendToDiary?: () => Promise<unknown>;
}

function QuoteRow({ quote, name, placeholder, onUpdate, onRemove, onSendToDiary }: QuoteRowProps) {
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [sending, setSending] = useState(false);

  if (editing) {
    return (
      <li aria-label={name}>
        <QuoteForm
          initial={{ text: quote.text, source: quote.source }}
          submitLabel="Сохранить"
          placeholder={placeholder}
          onCancel={() => setEditing(false)}
          onSubmit={async (draft) => {
            await onUpdate(draft);
            setEditing(false);
          }}
        />
      </li>
    );
  }

  const copy = async () => {
    try {
      await copyText(quoteText(quote));
      toast.success("Цитата скопирована");
    } catch (error) {
      toast.error(errorText(error, "Не удалось скопировать цитату"));
    }
  };

  /** Пока действие идёт, кнопка заблокирована; о сбое уже сообщила мутация вызывающего */
  const runWith = async (setBusy: (busy: boolean) => void, action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } catch {
      // Ошибку показало уведомление мутации, строке остаётся только снять блокировку
    } finally {
      setBusy(false);
    }
  };

  const remove = () => void runWith(setRemoving, onRemove);
  const sendToDiary = (send: () => Promise<unknown>) => void runWith(setSending, send);

  return (
    <li aria-label={name} className="flex gap-2 rounded-xl border border-line bg-panel px-3 py-2">
      <blockquote className="min-w-0 flex-1 border-l-2 border-amber-400/60 pl-3">
        <p className="text-sm whitespace-pre-wrap">{quote.text}</p>
        {quote.source ? (
          <footer className="mt-1 text-xs text-muted">— {quote.source}</footer>
        ) : null}
      </blockquote>
      <div className="flex shrink-0 items-start">
        <DiaryMark
          name={name}
          inDiary={Boolean(quote.diaryEntryId)}
          sending={sending}
          onSend={onSendToDiary && (() => sendToDiary(onSendToDiary))}
        />
        <IconButton label={`Копировать: ${name}`} onClick={() => void copy()}>
          <Copy className="size-3.5" />
        </IconButton>
        <IconButton label={`Изменить: ${name}`} onClick={() => setEditing(true)}>
          <Pencil className="size-3.5" />
        </IconButton>
        <IconButton
          label={`Удалить: ${name}`}
          disabled={removing}
          className="hover:text-danger"
          onClick={remove}
        >
          <Trash2 className="size-3.5" />
        </IconButton>
      </div>
    </li>
  );
}

interface DiaryMarkProps {
  readonly name: string;
  /** По цитате уже есть запись в дневнике */
  readonly inDiary: boolean;
  readonly sending: boolean;
  /** Отправить в дневник; без него кнопки нет */
  readonly onSend?: () => void;
}

/** Отметка «есть в дневнике» или кнопка «В дневник» */
function DiaryMark({ name, inDiary, sending, onSend }: DiaryMarkProps) {
  if (inDiary) {
    return (
      <span
        role="img"
        aria-label={`Есть запись в дневнике: ${name}`}
        title="Есть запись в дневнике"
        className="inline-flex size-8 items-center justify-center text-rose-300"
      >
        <BookHeart className="size-3.5" />
      </span>
    );
  }
  return onSend ? (
    <IconButton
      label={`В дневник: ${name}`}
      disabled={sending}
      className="hover:text-rose-300"
      onClick={onSend}
    >
      <BookPlus className="size-3.5" />
    </IconButton>
  ) : null;
}
