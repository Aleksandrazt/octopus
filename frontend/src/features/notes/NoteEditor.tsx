import { Archive, CalendarCheck, Pin, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  Chip,
  ConfirmButton,
  Dialog,
  Field,
  InlineNotice,
  Input,
  SaveState,
  Select,
  ChoiceSelect,
  Textarea,
} from "@/components/ui";
import { useAutosave, useLeaveWarning } from "@/lib/autosave";
import { errorText } from "@/lib/errors";
import { ignoreHandled } from "@/lib/promises";
import { parseTags } from "@/lib/tags";

import { NOTE_KINDS, type Note } from "./api";
import { useChangeNote, useDeleteNote, useFolders, useNote, useSaveNote } from "./hooks";
import { BODY_LENGTH, KIND_VIEWS, noteHeading } from "./options";
import { GoalFields, PostDraftButton } from "./NoteGoalFields";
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
          <InlineNotice>Не удалось открыть запись: {error.message}</InlineNotice>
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
/** Правка не досохранилась после закрытия записи: подписи «Не сохранено» уже не видно */
function reportLeaveError(error: unknown) {
  toast.error(errorText(error, "Правки записи не сохранены"));
}

function NoteForm({ note, onClose }: NoteFormProps) {
  const [title, setTitle] = useState(note.title ?? "");
  const [body, setBody] = useState(note.body);
  const [tags, setTags] = useState(note.tags.join(", "));
  const save = useSaveNote(note.id);
  const change = useChangeNote(note.id);
  const remove = useDeleteNote();
  const folders = useFolders().data ?? [];

  // Автосохранение записей молчит, пока видна подпись; после ухода сбой виден уведомлением
  const titleSave = useAutosave(
    title,
    note.title ?? "",
    (value) => save.mutateAsync({ title: value.trim() || null }),
    reportLeaveError,
  );
  const bodySave = useAutosave(
    body,
    note.body,
    (value) => save.mutateAsync({ body: value }),
    reportLeaveError,
  );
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
            ignoreHandled(titleSave.flush());
            ignoreHandled(bodySave.flush());
          }}
          note={!title.trim() && !body.trim() ? "Пустую запись не сохранить" : undefined}
        />
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Вид">
            {(control) => (
              <ChoiceSelect
                {...control}
                choices={NOTE_KINDS}
                label={(kind) => KIND_VIEWS[kind].label}
                value={note.kind}
                onChoose={(kind) => change.mutate({ kind })}
              />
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
          <span className="ml-auto">
            <ConfirmButton
              label="Удалить запись"
              confirmLabel="Точно удалить запись и её шаги? Нажми ещё раз"
              disabled={remove.isPending}
              onConfirm={() => remove.mutate(note.id, { onSuccess: onClose })}
            >
              <Trash2 className="size-4" />
            </ConfirmButton>
          </span>
        </div>
      </div>
    </Dialog>
  );
}

/** Состояние цели, горизонт и срок */
