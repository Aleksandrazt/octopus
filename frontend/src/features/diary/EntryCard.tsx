import { ImagePlus, Trash2, X } from "lucide-react";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";

import { Button, IconButton } from "@/components/ui/Button";
import { Confirm } from "@/components/ui/Dialog";
import { Field, Input, Textarea } from "@/components/ui/Field";

import type { Entry, EntryDraft } from "./api";
import { useAddPhotos, useCreateEntry, useDeleteEntry, useUpdateEntry } from "./hooks";
import { ACCEPTED_MEDIA_TYPES, selectMedia } from "./media";
import { PhotoCard } from "./PhotoCard";

/** Пустая строка в форме означает отсутствие заголовка или текста */
function toDraft(title: string, text: string): EntryDraft {
  return { title: title.trim() || null, text: text.trim() ? text : null };
}

/** Заметка дня: заголовок, текст, фото и видео с загрузкой нескольких файлов сразу */
export function EntryCard({ entry }: { readonly entry: Entry }) {
  const [title, setTitle] = useState(entry.title ?? "");
  const [text, setText] = useState(entry.text ?? "");
  const update = useUpdateEntry(entry.id);
  const remove = useDeleteEntry();
  const addPhotos = useAddPhotos(entry.id);
  const dirty = title !== (entry.title ?? "") || text !== (entry.text ?? "");

  return (
    <EntryForm
      label={entry.title ?? "Запись"}
      title={title}
      text={text}
      onTitle={setTitle}
      onText={setText}
      canSave={dirty && !update.isPending}
      uploading={addPhotos.isPending}
      onSave={() => update.mutate(toDraft(title, text))}
      onFiles={(files) => addPhotos.mutate(files.map((file) => ({ file })))}
      end={
        <Confirm
          trigger={
            <IconButton label="Удалить запись">
              <Trash2 className="size-4" />
            </IconButton>
          }
          title="Удалить запись?"
          description="Заметка и все её фото и видео будут удалены без возможности восстановления."
          confirmLabel="Удалить"
          onConfirm={() => remove.mutate(entry.id)}
        />
      }
    >
      {entry.photos.length ? (
        <ul aria-label="Фото и видео записи" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {entry.photos.map((photo) => (
            <li key={photo.id}>
              <PhotoCard photo={photo} />
            </li>
          ))}
        </ul>
      ) : null}
    </EntryForm>
  );
}

/**
 * Черновик новой записи. На сервере запись появляется только с текстом или файлами,
 * поэтому открытый и брошенный черновик не оставляет пустых записей в календаре
 */
export function DraftEntryCard({
  date,
  onClose,
}: {
  readonly date: string;
  readonly onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const create = useCreateEntry(date);
  const draft = toDraft(title, text);

  return (
    <EntryForm
      label="Новая запись"
      autoFocus
      title={title}
      text={text}
      onTitle={setTitle}
      onText={setText}
      canSave={Boolean(draft.title ?? draft.text) && !create.isPending}
      uploading={create.isPending}
      onSave={() => create.mutate({ draft }, { onSuccess: onClose })}
      onFiles={(files) =>
        create.mutate({ draft, photos: files.map((file) => ({ file })) }, { onSuccess: onClose })
      }
      end={
        <IconButton label="Отменить запись" disabled={create.isPending} onClick={onClose}>
          <X className="size-4" />
        </IconButton>
      }
    />
  );
}

interface EntryFormProps {
  readonly label: string;
  readonly title: string;
  readonly text: string;
  readonly onTitle: (value: string) => void;
  readonly onText: (value: string) => void;
  readonly canSave: boolean;
  readonly uploading: boolean;
  readonly onSave: () => void;
  readonly onFiles: (files: File[]) => void;
  readonly end: ReactNode;
  readonly autoFocus?: boolean;
  readonly children?: ReactNode;
}

/** Поля записи, сохранение, выбор файлов и действие в правом углу */
function EntryForm({
  label,
  title,
  text,
  onTitle,
  onText,
  canSave,
  uploading,
  onSave,
  onFiles,
  end,
  autoFocus,
  children,
}: EntryFormProps) {
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSave();
  };

  return (
    <article
      aria-label={label}
      className="flex flex-col gap-4 rounded-xl border border-line bg-panel p-4"
    >
      <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
        <Field label="Заголовок">
          {(control) => (
            <Input
              {...control}
              value={title}
              maxLength={200}
              autoFocus={autoFocus}
              placeholder="Как прошёл день"
              onChange={(event) => onTitle(event.target.value)}
            />
          )}
        </Field>
        <Field label="Заметка">
          {(control) => (
            <Textarea
              {...control}
              value={text}
              rows={5}
              placeholder="Что запомнилось сегодня"
              onChange={(event) => onText(event.target.value)}
            />
          )}
        </Field>
        <div className="flex items-center gap-2">
          <Button type="submit" variant="primary" disabled={!canSave}>
            Сохранить
          </Button>
          <MediaPicker uploading={uploading} onFiles={onFiles} />
          <span className="ml-auto">{end}</span>
        </div>
      </form>
      {children}
    </article>
  );
}

/** Кнопка выбора фото и видео; неподходящие файлы отсеиваются с объяснением */
function MediaPicker({
  uploading,
  onFiles,
}: {
  readonly uploading: boolean;
  readonly onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);

  const handleFiles = (files: FileList | null) => {
    // Выбор «Все файлы» в диалоге обходит accept, поэтому список проверяется ещё раз
    const { accepted, problems } = selectMedia(files ?? []);
    problems.forEach((problem) => toast.error(problem));
    if (accepted.length) {
      onFiles(accepted);
    }
    if (input.current) {
      input.current.value = "";
    }
  };

  return (
    <>
      <Button disabled={uploading} onClick={() => input.current?.click()}>
        <ImagePlus className="size-4" />
        {uploading ? "Загрузка…" : "Фото или видео"}
      </Button>
      <input
        ref={input}
        type="file"
        accept={ACCEPTED_MEDIA_TYPES}
        multiple
        hidden
        aria-label="Файлы фото и видео"
        onChange={(event) => handleFiles(event.target.files)}
      />
    </>
  );
}
