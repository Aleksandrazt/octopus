import { CalendarCheck, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { IconButton, Input } from "@/components/ui";
import { cn } from "@/lib/cn";

import type { Note, Step } from "./api";
import { useAddStep, useChangeStep, useDeleteStep } from "./hooks";
import { REVEAL_ON_HOVER, stepsProgress } from "./options";

const STEP_TEXT_LENGTH = 500;

/**
 * Шаги записи: отметка сделанного, правка текста, отметка «в план дня» и удаление.
 * У цели шаги — путь к ней, у заметки и идеи — просто список дел
 */
export function StepsEditor({ note }: { readonly note: Note }) {
  const [text, setText] = useState("");
  const add = useAddStep(note.id);
  const progress = stepsProgress(note.steps);

  const submit = () => {
    const value = text.trim();
    if (value && !add.isPending) {
      add.mutate(value, { onSuccess: () => setText("") });
    }
  };

  return (
    <section aria-label="Шаги" className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-muted">
        Шаги{progress ? <span className="ml-1.5 text-faint">{progress}</span> : null}
      </h3>
      {note.steps.length ? (
        <ul className="flex flex-col gap-1">
          {note.steps.map((step) => (
            <StepRow key={step.id} noteId={note.id} step={step} />
          ))}
        </ul>
      ) : null}
      <form
        className="flex items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Input
          aria-label="Новый шаг"
          placeholder={note.kind === "goal" ? "Следующий шаг к цели" : "Добавить шаг"}
          maxLength={STEP_TEXT_LENGTH}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <IconButton type="submit" label="Добавить шаг" disabled={!text.trim() || add.isPending}>
          <Plus className="size-4" />
        </IconButton>
      </form>
    </section>
  );
}

function StepRow({ noteId, step }: { readonly noteId: string; readonly step: Step }) {
  const [text, setText] = useState(step.text);
  const change = useChangeStep(noteId);
  const remove = useDeleteStep(noteId);

  const saveText = () => {
    const value = text.trim();
    if (!value) {
      setText(step.text);
    } else if (value !== step.text) {
      change.mutate({ id: step.id, changes: { text: value } });
    }
  };

  return (
    <li aria-label={step.text} className="group flex items-center gap-2">
      <input
        type="checkbox"
        aria-label={`Сделано: ${step.text}`}
        checked={step.done}
        disabled={change.isPending}
        onChange={(event) =>
          change.mutate({ id: step.id, changes: { done: event.target.checked } })
        }
        className="size-4 shrink-0 accent-section-notes"
      />
      <input
        aria-label="Текст шага"
        maxLength={STEP_TEXT_LENGTH}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={saveText}
        onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
        className={cn(
          "min-w-0 flex-1 rounded bg-transparent px-1 py-0.5 text-sm outline-none focus:bg-canvas",
          step.done && "text-muted line-through",
        )}
      />
      <IconButton
        size="sm"
        label={step.dayPlan ? "Убрать шаг из плана дня" : "Шаг в план дня"}
        aria-pressed={step.dayPlan}
        disabled={change.isPending}
        onClick={() => change.mutate({ id: step.id, changes: { dayPlan: !step.dayPlan } })}
        className={cn(!step.dayPlan && REVEAL_ON_HOVER)}
      >
        <CalendarCheck className={cn("size-3.5", step.dayPlan && "text-warning")} />
      </IconButton>
      <IconButton
        size="sm"
        label="Удалить шаг"
        disabled={remove.isPending}
        onClick={() => remove.mutate(step.id)}
        className={REVEAL_ON_HOVER}
      >
        <Trash2 className="size-3.5" />
      </IconButton>
    </li>
  );
}
