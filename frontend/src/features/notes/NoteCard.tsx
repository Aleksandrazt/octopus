import { CalendarCheck, Megaphone, Pin } from "lucide-react";

import { Badge, IconButton } from "@/components/ui";
import { cn } from "@/lib/cn";

import type { Note } from "./api";
import { useChangeNote } from "./hooks";
import {
  GOAL_STATUS_LABELS,
  HORIZON_LABELS,
  KIND_VIEWS,
  noteHeading,
  noteSnippet,
  REVEAL_ON_HOVER,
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
  const heading = noteHeading(note);
  const snippet = noteSnippet(note);
  const progress = stepsProgress(note.steps);
  const { icon: KindIcon, label: kindLabel } = KIND_VIEWS[note.kind];

  return (
    <li
      aria-label={heading}
      className="group flex gap-3 rounded-lg border border-line bg-panel px-3 py-2.5 hover:border-yellow-300/50"
    >
      <KindIcon aria-label={kindLabel} className="mt-0.5 size-4 shrink-0 text-faint" />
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
              className="text-xs text-yellow-200/80 hover:underline"
            >
              #{tag}
            </button>
          ))}
        </div>
      </div>
      <div className="flex shrink-0 items-start gap-0.5">
        <IconButton
          size="sm"
          label={note.dayPlan ? "Убрать из плана дня" : "В план дня"}
          aria-pressed={note.dayPlan}
          disabled={change.isPending}
          onClick={() => change.mutate({ dayPlan: !note.dayPlan })}
          className={cn(!note.dayPlan && REVEAL_ON_HOVER)}
        >
          <CalendarCheck className={cn("size-3.5", note.dayPlan && "text-warning")} />
        </IconButton>
        <IconButton
          size="sm"
          label={note.pinned ? "Открепить" : "Закрепить"}
          aria-pressed={note.pinned}
          disabled={change.isPending}
          onClick={() => change.mutate({ pinned: !note.pinned })}
          className={cn(!note.pinned && REVEAL_ON_HOVER)}
        >
          <Pin className={cn("size-3.5", note.pinned && "fill-current text-ink")} />
        </IconButton>
      </div>
    </li>
  );
}
