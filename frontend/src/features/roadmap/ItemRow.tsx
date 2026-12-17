import { Check, Circle, CircleDot, CircleSlash, Pencil, Trash2 } from "lucide-react";
import { useRef } from "react";

import { IconButton } from "@/components/ui/Button";
import { Confirm } from "@/components/ui/Dialog";
import { cn } from "@/lib/cn";

import {
  ITEM_PRIORITIES,
  ITEM_STATUSES,
  type ItemChanges,
  type ItemPriority,
  type ItemStatus,
  type PlanItem,
  type PlanPart,
} from "./api";
import { EditableText, InlineCode, MoveButtons, type EditableTextHandle } from "./controls";
import { useRemoveItem, useUpdateItem } from "./hooks";
import { PRIORITY_VIEWS, STATUS_VIEWS } from "./progress";

const STATUS_ICONS = {
  planned: Circle,
  in_progress: CircleDot,
  done: Check,
  cancelled: CircleSlash,
} as const satisfies Record<ItemStatus, unknown>;

const NO_PRIORITY = "";
const SMALL_SELECT =
  "h-7 rounded-md border border-line bg-canvas px-1.5 text-xs text-ink focus:border-accent focus:outline-none";

interface ItemRowProps {
  readonly item: PlanItem;
  readonly sectionId: string;
  /** Место пункта среди всех пунктов раздела, без учёта отбора */
  readonly index: number;
  readonly count: number;
  /** Перестановка доступна без отбора и только в порядке раздела, а не по важности */
  readonly movable: boolean;
  /** Все части: из них собирается список разделов для переноса */
  readonly parts: ReadonlyArray<PlanPart>;
}

/** Пункт плана: флажок «сделано», текст, состояние, приоритет, перенос и удаление */
export function ItemRow({ item, sectionId, index, count, movable, parts }: ItemRowProps) {
  const update = useUpdateItem();
  const remove = useRemoveItem();
  const change = (changes: ItemChanges) => update.mutate({ id: item.id_, changes });
  const status = STATUS_VIEWS[item.status];
  const Icon = STATUS_ICONS[item.status];
  const finished = item.status === "done" || item.status === "cancelled";
  const editor = useRef<EditableTextHandle>(null);

  return (
    <li
      aria-label={`${status.label}: ${item.text}`}
      className="group/row relative flex items-start gap-2 rounded-md px-1 py-1 text-sm hover:bg-raised/40"
    >
      <IconButton
        label={item.status === "done" ? "Вернуть в план" : "Отметить сделанным"}
        aria-pressed={item.status === "done"}
        onClick={() => change({ status: item.status === "done" ? "planned" : "done" })}
        className={cn("size-6", status.tone)}
      >
        <Icon className="size-4" />
      </IconButton>
      <EditableText
        value={item.text}
        label="текст пункта"
        onSave={(text) => change({ text })}
        editButton={false}
        ref={editor}
        className={cn("min-w-48 pt-0.5", finished && "text-muted")}
      >
        <span className={cn(item.status === "cancelled" && "line-through")}>
          <InlineCode text={item.text} />
        </span>
        {item.priority ? (
          <span
            className={cn(
              "ml-2 rounded-full px-1.5 py-0.5 align-middle text-[11px]",
              PRIORITY_VIEWS[item.priority].badge,
            )}
          >
            {PRIORITY_VIEWS[item.priority].label}
          </span>
        ) : null}
        {item.status === "in_progress" ? (
          <span className="ml-2 rounded-full bg-amber-500/15 px-1.5 py-0.5 align-middle text-[11px] text-amber-300">
            В работе
          </span>
        ) : null}
      </EditableText>
      <span
        className={cn(
          // Панель лежит поверх строки и не меняет её высоту: при прокрутке ничего не прыгает
          "pointer-events-none absolute top-0.5 right-1 z-10 flex items-center gap-1 rounded-md border border-line bg-panel p-0.5 opacity-0 shadow-lg",
          "group-focus-within/row:pointer-events-auto group-focus-within/row:opacity-100",
          "group-hover/row:pointer-events-auto group-hover/row:opacity-100",
          // Пока открыто поле правки, панель не закрывает его край
          "group-has-[input]/row:hidden",
        )}
      >
        <IconButton
          label="Изменить: текст пункта"
          onClick={() => editor.current?.edit()}
          className="size-7"
        >
          <Pencil className="size-3.5" />
        </IconButton>
        <select
          aria-label="Состояние"
          value={item.status}
          onChange={(event) => change({ status: event.target.value as ItemStatus })}
          className={SMALL_SELECT}
        >
          {ITEM_STATUSES.map((value) => (
            <option key={value} value={value}>
              {STATUS_VIEWS[value].label}
            </option>
          ))}
        </select>
        <select
          aria-label="Приоритет"
          value={item.priority ?? NO_PRIORITY}
          onChange={(event) =>
            change({ priority: (event.target.value || null) as ItemPriority | null })
          }
          className={SMALL_SELECT}
        >
          <option value={NO_PRIORITY}>Без приоритета</option>
          {ITEM_PRIORITIES.map((value) => (
            <option key={value} value={value}>
              {PRIORITY_VIEWS[value].label}
            </option>
          ))}
        </select>
        <select
          aria-label="Перенести в раздел"
          value={sectionId}
          onChange={(event) => change({ section_id: event.target.value })}
          className={cn(SMALL_SELECT, "max-w-40")}
        >
          {parts.map((part) => (
            <optgroup key={part.id_} label={part.title}>
              {part.sections.map((section) => (
                <option key={section.id_} value={section.id_}>
                  {section.title}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {movable ? (
          <MoveButtons
            name={item.text}
            index={index}
            count={count}
            onMove={(position) => change({ position })}
          />
        ) : null}
        <Confirm
          trigger={
            <IconButton label={`Удалить: ${item.text}`} className="size-7">
              <Trash2 className="size-3.5" />
            </IconButton>
          }
          title="Удалить пункт?"
          description={item.text}
          confirmLabel="Удалить"
          onConfirm={() => remove.mutate(item.id_)}
        />
      </span>
    </li>
  );
}
