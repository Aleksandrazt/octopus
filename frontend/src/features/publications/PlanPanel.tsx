import { ListChecks, PanelRightClose, PanelRightOpen, Plus, X } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import { cn } from "@/lib/cn";

import type { EditablePlanPoint } from "./plan";

/** Совпадают с PLAN_POINTS_LIMIT и PLAN_POINT_LIMIT в services/publications */
const PLAN_POINTS_MAX = 200;
const PLAN_POINT_MAX = 1000;

interface PlanPanelProps {
  readonly plan: ReadonlyArray<EditablePlanPoint>;
  readonly onChange: (plan: ReadonlyArray<EditablePlanPoint>) => void;
  /** Панель развёрнута; свёрнутая оставляет редактору всю ширину */
  readonly open: boolean;
  readonly onToggle: () => void;
}

/**
 * План поста рядом с редактором: скелет, в который подглядывают, пока пишут,
 * и где отмечают уже упомянутое. Текст поста план не меняет
 */
export function PlanPanel({ plan, onChange, open, onToggle }: PlanPanelProps) {
  const done = plan.filter((point) => point.done).length;
  const progress = plan.length ? `${done}/${plan.length}` : null;

  if (!open) {
    return (
      <button
        type="button"
        aria-expanded={false}
        onClick={onToggle}
        className="flex w-full items-center gap-2 rounded-xl border border-line bg-panel px-3 py-2 text-sm font-semibold hover:bg-raised"
      >
        <ListChecks className="size-4 text-emerald-300" />
        План
        {progress ? <span className="text-xs font-normal text-faint">{progress}</span> : null}
        <PanelRightOpen className="ml-auto size-4 text-muted lg:ml-0" />
      </button>
    );
  }

  const replace = (point: EditablePlanPoint) =>
    onChange(plan.map((item) => (item.id === point.id ? point : item)));
  const remove = (id: string) => onChange(plan.filter((item) => item.id !== id));

  return (
    <section
      aria-label="План поста"
      className="flex flex-col gap-2 rounded-xl border border-line bg-panel p-3"
    >
      <h2 className="text-sm font-semibold">
        <button
          type="button"
          aria-expanded
          onClick={onToggle}
          className="flex w-full items-center gap-2 rounded-md hover:text-ink"
        >
          <ListChecks className="size-4 text-emerald-300" />
          План
          {progress ? (
            <span className="text-xs font-normal text-faint">упомянуто {progress}</span>
          ) : null}
          <PanelRightClose className="ml-auto size-4 text-muted" />
        </button>
      </h2>
      {plan.length ? (
        <ul aria-label="Пункты плана" className="flex flex-col gap-0.5">
          {plan.map((point) => (
            <PlanRow
              key={point.id}
              point={point}
              onChange={replace}
              onRemove={() => remove(point.id)}
            />
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted">
          Набросай, о чём сказать. Пункты не попадают в текст: подглядывай в них и отмечай
          упомянутое.
        </p>
      )}
      {plan.length < PLAN_POINTS_MAX ? (
        <NewPoint
          onAdd={(text) => onChange([...plan, { id: crypto.randomUUID(), text, done: false }])}
        />
      ) : null}
    </section>
  );
}

interface PlanRowProps {
  readonly point: EditablePlanPoint;
  readonly onChange: (point: EditablePlanPoint) => void;
  readonly onRemove: () => void;
}

function PlanRow({ point, onChange, onRemove }: PlanRowProps) {
  const name = point.text || "пустой пункт";
  return (
    <li className="group flex items-start gap-2 rounded-md px-1 py-0.5 hover:bg-raised">
      <input
        type="checkbox"
        aria-label={`Упомянуто: ${name}`}
        checked={point.done}
        onChange={(event) => onChange({ ...point, done: event.target.checked })}
        className="mt-1.5 shrink-0 accent-emerald-400"
      />
      <textarea
        aria-label={`Пункт плана: ${name}`}
        value={point.text}
        rows={1}
        maxLength={PLAN_POINT_MAX}
        onChange={(event) => onChange({ ...point, text: event.target.value })}
        // Стёртый пункт убирается, когда из него уходят
        onBlur={() => (point.text.trim() ? undefined : onRemove())}
        className={cn(
          "field-sizing-content min-w-0 flex-1 resize-none bg-transparent py-0.5 text-sm outline-none",
          point.done && "text-faint line-through",
        )}
      />
      <button
        type="button"
        aria-label={`Удалить пункт: ${name}`}
        onClick={onRemove}
        className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded text-faint opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:text-ink focus:opacity-100"
      >
        <X className="size-3.5" />
      </button>
    </li>
  );
}

/** Поле нового пункта: Enter добавляет его и оставляет фокус для следующего */
function NewPoint({ onAdd }: { readonly onAdd: (text: string) => void }) {
  const [text, setText] = useState("");
  const add = () => {
    const trimmed = text.trim();
    if (trimmed) {
      onAdd(trimmed);
      setText("");
    }
  };
  const handleKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      add();
    }
  };
  return (
    <div className="flex items-center gap-1">
      <input
        aria-label="Новый пункт плана"
        placeholder="Новый пункт…"
        value={text}
        maxLength={PLAN_POINT_MAX}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={handleKey}
        className="min-w-0 flex-1 rounded-md border border-line bg-canvas px-2 py-1 text-sm outline-none focus:border-accent/70"
      />
      <button
        type="button"
        aria-label="Добавить пункт"
        onClick={add}
        disabled={!text.trim()}
        className="inline-flex size-7 items-center justify-center rounded text-muted hover:bg-raised hover:text-ink disabled:opacity-40"
      >
        <Plus className="size-4" />
      </button>
    </div>
  );
}
