import { Archive, ArchiveRestore, CalendarCheck, GripVertical, Megaphone, Pin } from "lucide-react";

import { Badge, IconButton } from "@/components/ui";
import { cn } from "@/lib/cn";

import type { Note } from "./api";
import { DeleteNoteButton } from "./DeleteNoteButton";
import { useChangeNote, useFolders, useMoveNote } from "./hooks";
import {
  GOAL_STATUS_LABELS,
  HORIZON_LABELS,
  KIND_VIEWS,
  NOTE_DRAG_TYPE,
  noteHeading,
  noteSnippet,
  stepsProgress,
} from "./options";

interface NoteCardProps {
  readonly note: Note;
  readonly onOpen: () => void;
  /** Нажатие на тег отбирает записи с ним */
  readonly onTag: (tag: string) => void;
}

/** Карточка записи: вид, заголовок, начало текста, теги, отметки и прогресс цели */
export function NoteCard({ note, onOpen, onTag }: NoteCardProps) {
  const change = useChangeNote(note.id);
  const move = useMoveNote();
  const folders = useFolders().data ?? [];
  const heading = noteHeading(note);
  const snippet = noteSnippet(note);
  const progress = stepsProgress(note.steps);
  const { icon: KindIcon, label: kindLabel } = KIND_VIEWS[note.kind];

  return (
    <li
      aria-label={heading}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(NOTE_DRAG_TYPE, note.id);
        event.dataTransfer.effectAllowed = "move";
      }}
      className="group relative flex gap-3 rounded-xl border border-line bg-panel px-4 py-3 shadow-sm shadow-black/20 transition-colors hover:border-section-notes/50"
    >
      <GripVertical
        aria-hidden
        className="-mx-1.5 mt-0.5 hidden size-4 shrink-0 cursor-grab text-faint opacity-0 group-hover:opacity-100 md:block"
      />
      <KindIcon aria-label={kindLabel} className="mt-0.5 size-4 shrink-0 text-faint" />
      {/* На широком экране действия стоят справа от текста, на телефоне — под ним */}
      <div className="flex min-w-0 flex-1 flex-col gap-2 lg:flex-row lg:items-start lg:gap-4">
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onOpen}
            className={cn(
              "max-w-full text-left text-sm font-medium hover:underline",
              note.goalStatus === "done" && "text-muted line-through",
            )}
          >
            {heading}
          </button>
          {snippet ? (
            <p className="mt-0.5 line-clamp-2 text-sm whitespace-pre-line text-muted">{snippet}</p>
          ) : null}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {note.kind === "goal" && note.goalStatus ? (
              <Badge tone={note.goalStatus === "active" ? "info" : "neutral"}>
                {GOAL_STATUS_LABELS[note.goalStatus]}
              </Badge>
            ) : null}
            {note.horizon ? <Badge>{HORIZON_LABELS[note.horizon]}</Badge> : null}
            {progress ? <Badge aria-label={`Шаги: ${progress}`}>Шаги {progress}</Badge> : null}
            {note.dayPlan ? (
              <Badge tone="warning">
                <CalendarCheck className="size-3" />В плане дня
              </Badge>
            ) : null}
            {note.publicationId ? (
              <Badge tone="accent">
                <Megaphone className="size-3" />
                Заготовка поста
              </Badge>
            ) : null}
            {note.tags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => onTag(tag)}
                className="text-xs text-section-notes/80 hover:underline"
              >
                #{tag}
              </button>
            ))}
          </div>
        </div>
        {/* Действия видны всегда, а не только при наведении: у каждой кнопки есть подсказка */}
        <div
          role="group"
          aria-label={`Действия: ${heading}`}
          className="flex shrink-0 flex-wrap items-center gap-0.5"
        >
          <select
            aria-label={`Папка: ${heading}`}
            title="Перенести в папку"
            value={note.folderId ?? ""}
            disabled={move.isPending}
            onChange={(event) => move.mutate({ id: note.id, folderId: event.target.value || null })}
            className="mr-1 h-7 max-w-36 rounded-md border border-transparent bg-raised/50 px-2 text-xs text-muted transition-colors hover:bg-raised hover:text-ink"
          >
            <option value="">Входящие</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.name}
              </option>
            ))}
          </select>
          <IconButton
            size="sm"
            label={note.dayPlan ? "Убрать из плана дня" : "В план дня"}
            aria-pressed={note.dayPlan}
            disabled={change.isPending}
            onClick={() => change.mutate({ dayPlan: !note.dayPlan })}
          >
            <CalendarCheck className={cn("size-3.5", note.dayPlan && "text-warning")} />
          </IconButton>
          <IconButton
            size="sm"
            label={note.pinned ? "Открепить" : "Закрепить"}
            aria-pressed={note.pinned}
            disabled={change.isPending}
            onClick={() => change.mutate({ pinned: !note.pinned })}
          >
            <Pin className={cn("size-3.5", note.pinned && "fill-current text-ink")} />
          </IconButton>
          <IconButton
            size="sm"
            label={note.archived ? "Вернуть из архива" : "В архив"}
            disabled={change.isPending}
            onClick={() => change.mutate({ archived: !note.archived })}
          >
            {note.archived ? (
              <ArchiveRestore className="size-3.5" />
            ) : (
              <Archive className="size-3.5" />
            )}
          </IconButton>
          <DeleteNoteButton note={note} />
        </div>
      </div>
    </li>
  );
}
