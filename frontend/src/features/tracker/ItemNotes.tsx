import { Pencil, Plus, Trash2 } from "lucide-react";
import { format } from "date-fns";
import { ru } from "date-fns/locale/ru";
import { useState } from "react";

import { Button, IconButton } from "@/components/ui/Button";
import { Field, Textarea } from "@/components/ui/Field";
import { ignoreHandled } from "@/lib/promises";

import type { ItemNote, TrackedItem } from "./api";
import { useItemNotes } from "./hooks";

/** Предел сервиса на длину заметки */
const NOTE_LIMIT = 10_000;

/** Заметки позиции: мысли по ходу чтения или просмотра, сохраняются сразу */
export function ItemNotes({ item }: { readonly item: TrackedItem }) {
  const { add, update, remove } = useItemNotes(item.id);
  return (
    <section aria-label="Заметки" className="flex flex-col gap-4">
      <NoteForm submitLabel="Добавить заметку" onSubmit={(text) => add.mutateAsync(text)} />
      {item.notes.length ? (
        <ul className="flex flex-col gap-2">
          {item.notes.map((note, index) => (
            <NoteRow
              key={note.id}
              note={note}
              name={`Заметка ${index + 1}`}
              removing={remove.isPending && remove.variables === note.id}
              onUpdate={(text) => update.mutateAsync({ id: note.id, text })}
              onRemove={() => remove.mutate(note.id)}
            />
          ))}
        </ul>
      ) : (
        <p className="rounded-xl border border-dashed border-line px-6 py-8 text-center text-sm text-muted">
          Заметок пока нет. Записывай мысли по ходу: они останутся здесь и никуда не отправятся.
        </p>
      )}
    </section>
  );
}

interface NoteFormProps {
  readonly initial?: string;
  readonly submitLabel: string;
  readonly onSubmit: (text: string) => Promise<unknown>;
  readonly onCancel?: () => void;
}

function NoteForm({ initial = "", submitLabel, onSubmit, onCancel }: NoteFormProps) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      await onSubmit(text.trim());
      setText("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-2 rounded-xl border border-line bg-panel p-3"
      onSubmit={(event) => {
        event.preventDefault();
        // Ошибку сохранения показывает мутация, набранный текст остаётся в поле
        ignoreHandled(submit());
      }}
    >
      <Field label="Заметка">
        {(props) => (
          <Textarea
            {...props}
            value={text}
            maxLength={NOTE_LIMIT}
            onChange={(event) => setText(event.target.value)}
          />
        )}
      </Field>
      <div className="flex justify-end gap-2">
        {onCancel ? <Button onClick={onCancel}>Отмена</Button> : null}
        <Button type="submit" variant="primary" disabled={busy || !text.trim()}>
          {onCancel ? null : <Plus className="size-4" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

interface NoteRowProps {
  readonly note: ItemNote;
  readonly name: string;
  readonly removing: boolean;
  readonly onUpdate: (text: string) => Promise<unknown>;
  readonly onRemove: () => void;
}

function NoteRow({ note, name, removing, onUpdate, onRemove }: NoteRowProps) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <li aria-label={name}>
        <NoteForm
          initial={note.text}
          submitLabel="Сохранить"
          onCancel={() => setEditing(false)}
          onSubmit={async (text) => {
            await onUpdate(text);
            setEditing(false);
          }}
        />
      </li>
    );
  }
  return (
    <li aria-label={name} className="flex gap-2 rounded-xl border border-line bg-panel px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-sm break-words whitespace-pre-wrap">{note.text}</p>
        <p className="mt-1 text-xs text-faint">
          {format(note.createdAt, "d MMM yyyy, HH:mm", { locale: ru })}
        </p>
      </div>
      <div className="flex shrink-0 items-start">
        <IconButton label={`Изменить: ${name}`} onClick={() => setEditing(true)}>
          <Pencil className="size-3.5" />
        </IconButton>
        <IconButton
          label={`Удалить: ${name}`}
          disabled={removing}
          className="hover:text-danger"
          onClick={onRemove}
        >
          <Trash2 className="size-3.5" />
        </IconButton>
      </div>
    </li>
  );
}
