import { Archive, CalendarCheck, Megaphone, Pin, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import {
  Button,
  buttonClassName,
  Chip,
  Confirm,
  Dialog,
  Field,
  Input,
  SaveState,
  Select,
  Textarea,
} from "@/components/ui";
import { useAutosave, useLeaveWarning } from "@/lib/autosave";

import { GOAL_STATUSES, HORIZONS, NOTE_KINDS, type Note } from "./api";
import {
  useChangeNote,
  useDeleteNote,
  useDraftPost,
  useFolders,
  useNote,
  useNotesFeatures,
  useSaveNote,
} from "./hooks";
import {
  BODY_LENGTH,
  GOAL_STATUS_LABELS,
  HORIZON_LABELS,
  KIND_VIEWS,
  noteHeading,
  parseTags,
} from "./options";
import { StepsEditor } from "./StepsEditor";

const TITLE_LENGTH = 200;
/** Значение «Входящие» в списке папок: у записи нет папки */
const INBOX = "";

interface NoteEditorProps {
  readonly id: string;
  readonly onClose: () => void;
}

/** Окно записи: загружает её и показывает редактор, ошибку или «записи нет» */
export function NoteEditor({ id, onClose }: NoteEditorProps) {
  const { data: note, isPending, isError, error } = useNote(id);
  const close = (open: boolean) => !open && onClose();

  if (isPending || isError) {
    return (
      <Dialog open onOpenChange={close} title="Запись" closeOnOutsideClick>
        {isError ? (
          <p role="alert" className="text-sm text-red-300">
            Не удалось открыть запись: {error.message}
          </p>
        ) : (
          <p className="text-sm text-muted">Загрузка…</p>
        )}
      </Dialog>
    );
  }
  return <NoteForm note={note} onClose={onClose} />;
}

interface NoteFormProps {
  readonly note: Note;
  readonly onClose: () => void;
}

/**
 * Редактор записи. Заголовок и текст сохраняются сами после паузы во вводе, теги —
 * при уходе из поля, остальное — сразу при выборе
 */
function NoteForm({ note, onClose }: NoteFormProps) {
  const [title, setTitle] = useState(note.title ?? "");
  const [body, setBody] = useState(note.body);
  const [tags, setTags] = useState(note.tags.join(", "));
  const save = useSaveNote(note.id);
  const change = useChangeNote(note.id);
  const remove = useDeleteNote();
  const folders = useFolders().data ?? [];

  const titleSave = useAutosave(title, note.title ?? "", (value) =>
    save.mutateAsync({ title: value.trim() || null }),
  );
  const bodySave = useAutosave(body, note.body, (value) => save.mutateAsync({ body: value }));
  const dirty = titleSave.dirty || bodySave.dirty;
  useLeaveWarning(dirty);

  const saveTags = () => {
    const next = parseTags(tags);
    setTags(next.join(", "));
    if (next.join() !== note.tags.join()) {
      change.mutate({ tags: next });
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={noteHeading({ title: title.trim() || null, body }) || "Запись"}
      status={
        <SaveState
          saving={save.isPending}
          failed={titleSave.failed || bodySave.failed}
          dirty={dirty}
          onRetry={() => {
            void titleSave.flush().catch(() => undefined);
            void bodySave.flush().catch(() => undefined);
          }}
          note={!title.trim() && !body.trim() ? "Пустую запись не сохранить" : undefined}
        />
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Вид">
            {(control) => (
              <Select
                {...control}
                value={note.kind}
                onChange={(event) => change.mutate({ kind: event.target.value as Note["kind"] })}
              >
                {NOTE_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {KIND_VIEWS[kind].label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Папка">
            {(control) => (
              <Select
                {...control}
                value={note.folderId ?? INBOX}
                onChange={(event) => change.mutate({ folderId: event.target.value || null })}
              >
                <option value={INBOX}>Входящие</option>
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <Field label="Заголовок" hint="Без заголовка им станет первая строка текста">
          {(control) => (
            <Input
              {...control}
              maxLength={TITLE_LENGTH}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          )}
        </Field>
        <Field label="Текст">
          {(control) => (
            <Textarea
              {...control}
              className="min-h-40"
              maxLength={BODY_LENGTH}
              value={body}
              onChange={(event) => setBody(event.target.value)}
            />
          )}
        </Field>
        <Field label="Теги" hint="Через запятую или пробел, решётка не нужна">
          {(control) => (
            <Input
              {...control}
              value={tags}
              placeholder="испанский, путешествия"
              onChange={(event) => setTags(event.target.value)}
              onBlur={saveTags}
              onKeyDown={(event) => event.key === "Enter" && saveTags()}
            />
          )}
        </Field>
        <div role="group" aria-label="Отметки" className="flex flex-wrap gap-1">
          <Chip
            size="md"
            tone="warning"
            pressed={note.dayPlan}
            busy={change.isPending}
            onClick={() => change.mutate({ dayPlan: !note.dayPlan })}
          >
            <CalendarCheck className="size-3.5" />В план дня
          </Chip>
          <Chip
            size="md"
            pressed={note.pinned}
            busy={change.isPending}
            onClick={() => change.mutate({ pinned: !note.pinned })}
          >
            <Pin className="size-3.5" />
            Закрепить
          </Chip>
          <Chip
            size="md"
            tone="neutral"
            pressed={note.archived}
            busy={change.isPending}
            onClick={() => change.mutate({ archived: !note.archived })}
          >
            <Archive className="size-3.5" />В архиве
          </Chip>
        </div>
        {note.kind === "goal" ? <GoalFields note={note} /> : null}
        <StepsEditor note={note} />
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
          <PostDraftButton note={note} />
          <Confirm
            title="Удалить запись?"
            description="Запись и её шаги удалятся без возможности вернуть. Заготовка поста останется в «Публикациях»."
            confirmLabel="Удалить"
            onConfirm={() => remove.mutate(note.id, { onSuccess: onClose })}
            trigger={
              <Button variant="ghost" className="ml-auto">
                <Trash2 className="size-4" />
                Удалить
              </Button>
            }
          />
        </div>
      </div>
    </Dialog>
  );
}

/** Состояние цели, горизонт и срок */
function GoalFields({ note }: { readonly note: Note }) {
  const change = useChangeNote(note.id);
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Состояние цели">
        {(control) => (
          <Select
            {...control}
            value={note.goalStatus ?? "active"}
            onChange={(event) =>
              change.mutate({ goalStatus: event.target.value as Note["goalStatus"] })
            }
          >
            {GOAL_STATUSES.map((status) => (
              <option key={status} value={status}>
                {GOAL_STATUS_LABELS[status]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="Горизонт">
        {(control) => (
          <Select
            {...control}
            value={note.horizon ?? ""}
            onChange={(event) =>
              change.mutate({ horizon: (event.target.value || null) as Note["horizon"] })
            }
          >
            <option value="">Не задан</option>
            {HORIZONS.map((horizon) => (
              <option key={horizon} value={horizon}>
                {HORIZON_LABELS[horizon]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="Срок">
        {(control) => (
          <Input
            {...control}
            type="date"
            value={note.targetDate ?? ""}
            onChange={(event) => change.mutate({ targetDate: event.target.value || null })}
          />
        )}
      </Field>
    </div>
  );
}

/**
 * Заготовка поста в «Публикациях». Есть — ссылка на неё; публикации не подключены —
 * кнопки нет совсем
 */
function PostDraftButton({ note }: { readonly note: Note }) {
  const features = useNotesFeatures().data;
  const draft = useDraftPost(note.id);
  if (note.publicationId) {
    return (
      <Link to={`/publications/${note.publicationId}`} className={buttonClassName({})}>
        <Megaphone className="size-4" />
        Открыть заготовку поста
      </Link>
    );
  }
  if (!features?.publications) {
    return null;
  }
  return (
    <Button disabled={draft.isPending} onClick={() => draft.mutate()}>
      <Megaphone className="size-4" />
      Заготовка поста
    </Button>
  );
}
