import { Pencil, Trash2 } from "lucide-react";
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

/**
 * Отдельные заметки, сохранённые раньше списком. Новые пишутся одним текстом в NotesField,
 * а эти остаются доступны для правки и удаления
 */
export function ItemNotes({ item }: { readonly item: TrackedItem }) {
  const { update, remove } = useItemNotes();
  if (!item.notes.length) {
    return null;
  }
  return (
    <section aria-label="Отдельные заметки" className="flex flex-col gap-2">
      <p className="text-xs text-muted">
        Отдельные заметки — остались с прежней версии, в дневник и пост не попадают
      </p>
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
    </section>
  );
}

interface NoteFormProps {
  readonly initial: string;
  readonly onSubmit: (text: string) => Promise<unknown>;
  readonly onCancel: () => void;
}

function NoteForm({ initial, onSubmit, onCancel }: NoteFormProps) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      await onSubmit(text.trim());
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
        <Button onClick={onCancel}>Отмена</Button>
        <Button type="submit" variant="primary" disabled={busy || !text.trim()}>
          Сохранить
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
