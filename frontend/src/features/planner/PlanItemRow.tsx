import { ArrowDown, ArrowRight, ArrowUp, Pencil, Repeat, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";

import { Button, IconButton } from "@/components/ui/Button";
import { Confirm, Dialog } from "@/components/ui/Dialog";
import { parseIsoDate, shiftDay, toIsoDate } from "@/lib/dates";
import { cn } from "@/lib/cn";

import type { PlanItem, PlanSource } from "./api";
import { useDeleteItem, useUpdateItem } from "./hooks";
import { ItemFields } from "./ItemFields";
import { fromDraft, toDraft, validateItem, type ItemErrors, type ItemValues } from "./itemForm";
import { SOURCE_LABELS, timeRange } from "./schedule";

/** Куда ведёт отметка источника дела */
const SOURCE_LINKS: Partial<Record<PlanSource, (ref: string, day: string) => string>> = {
  tracker: () => "/tracker",
  publication: (ref) => `/publications/${ref}`,
  // Пункт проекта («проект:пункт») открывает проект, пункт «Осьминога» — командный центр
  roadmap: (ref) => (ref.includes(":") ? `/projects/${ref.split(":")[0]}` : "/center/plans"),
  // Запись или шаг цели («запись:шаг») открывают окно записи в разделе заметок
  notes: (ref) => `/notes?note=${ref.split(":")[0]}`,
  // Рецепт открывается в разделе «Здоровье и уход»
  recipe: (ref) => `/care/recipes/${ref}`,
  // Напоминание дневника открывает черновик записи нужного типа в день дела
  diary: (ref, day) => `/diary/day/${day}?template=${ref}`,
};

interface ItemRowProps {
  readonly item: PlanItem;
  /** Соседи в списке без времени, с которыми дело меняется местами */
  readonly previous?: PlanItem;
  readonly next?: PlanItem;
}

function tomorrowOf(day: string): string {
  return toIsoDate(shiftDay(parseIsoDate(day) ?? new Date(), 1));
}

export function ItemRow({ item, previous, next }: ItemRowProps) {
  const [editing, setEditing] = useState(false);
  const update = useUpdateItem();
  const remove = useDeleteItem();
  const range = timeRange(item.startTime, item.endTime);
  const link = item.sourceRef ? SOURCE_LINKS[item.source]?.(item.sourceRef, item.day) : undefined;
  const swap = (other: PlanItem) => {
    update.mutate({ id: item.id, changes: { position: other.position } });
    update.mutate({ id: other.id, changes: { position: item.position } });
  };

  return (
    <li
      className={cn(
        "group flex items-start gap-3 rounded-xl border border-line bg-panel px-3 py-2 shadow-sm shadow-black/20 transition",
        item.done && "opacity-60",
      )}
    >
      <input
        type="checkbox"
        checked={item.done}
        aria-label={`Сделано: ${item.title}`}
        onChange={(event) =>
          update.mutate({ id: item.id, changes: { done: event.target.checked } })
        }
        className="check-round mt-2 size-5"
      />
      {/* Отступы ставят первую строку вровень со значками справа */}
      <div className="min-w-0 flex-1 py-1.5">
        <p className={cn("text-sm", item.done && "line-through")}>
          {range ? <span className="mr-2 font-mono text-xs text-muted">{range}</span> : null}
          {item.title}
        </p>
        <p className="flex flex-wrap items-center gap-x-3 text-xs text-faint">
          {item.source === "routine" || item.routineId ? (
            <span className="inline-flex items-center gap-1">
              <Repeat className="size-3" />
              Регулярное
            </span>
          ) : null}
          {link ? (
            <Link to={link} className="hover:text-accent">
              {SOURCE_LABELS[item.source]}
            </Link>
          ) : null}
          {item.notes ? <span className="whitespace-pre-line">{item.notes}</span> : null}
        </p>
      </div>
      <div className="flex shrink-0 items-center opacity-70 group-hover:opacity-100">
        {previous ? (
          <IconButton label="Выше" onClick={() => swap(previous)}>
            <ArrowUp className="size-4" />
          </IconButton>
        ) : null}
        {next ? (
          <IconButton label="Ниже" onClick={() => swap(next)}>
            <ArrowDown className="size-4" />
          </IconButton>
        ) : null}
        {!item.done ? (
          <IconButton
            label="Перенести на завтра"
            onClick={() => update.mutate({ id: item.id, changes: { day: tomorrowOf(item.day) } })}
          >
            <ArrowRight className="size-4" />
          </IconButton>
        ) : null}
        <IconButton label="Изменить" onClick={() => setEditing(true)}>
          <Pencil className="size-4" />
        </IconButton>
        <Confirm
          trigger={
            <IconButton label={`Удалить: ${item.title}`}>
              <Trash2 className="size-4" />
            </IconButton>
          }
          title="Удалить дело?"
          subject={item.title}
          description="Пропадёт из плана дня."
          confirmLabel="Удалить"
          onConfirm={() => remove.mutate(item.id)}
        />
      </div>
      {editing ? <EditItemDialog item={item} onClose={() => setEditing(false)} /> : null}
    </li>
  );
}

function EditItemDialog({
  item,
  onClose,
}: {
  readonly item: PlanItem;
  readonly onClose: () => void;
}) {
  const [values, setValues] = useState<ItemValues>(() => fromDraft(item));
  const [errors, setErrors] = useState<ItemErrors>({});
  const update = useUpdateItem();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = validateItem(values);
    setErrors(found);
    if (Object.keys(found).length === 0) {
      update.mutate({ id: item.id, changes: toDraft(values) }, { onSuccess: onClose });
    }
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())} title="Изменить дело">
      <form onSubmit={submit} noValidate className="flex w-[min(480px,86vw)] flex-col gap-4">
        <ItemFields
          values={values}
          errors={errors}
          onChange={(changes) => setValues((current) => ({ ...current, ...changes }))}
        />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Отмена</Button>
          <Button type="submit" variant="primary" disabled={update.isPending}>
            Сохранить
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
