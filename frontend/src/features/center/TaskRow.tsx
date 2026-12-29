import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronsUp,
  Copy,
  GripVertical,
  Pencil,
  Trash2,
} from "lucide-react";
import { useRef, useState, type DragEvent } from "react";

import { Confirm, IconButton } from "@/components/ui";
import { cn } from "@/lib/cn";
import { copyWithNotice } from "@/lib/notify";

import { pastedImages, type Area, type Task, type TaskChanges } from "./api";
import { useBoard } from "./board";
import { EditableText, InlineCode, type EditableTextHandle } from "./controls";
import { useAddTaskImages } from "./hooks";
import { PickImages, TaskImages } from "./TaskImages";

const SMALL_SELECT =
  "h-7 max-w-36 rounded-md bg-raised/70 px-2 text-xs text-ink transition-colors hover:bg-raised focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none";
/** Тип данных перетаскивания: id записи */
export const DRAG_TYPE = "application/x-octopus-task";

interface TaskRowProps {
  readonly task: Task;
  readonly areas: ReadonlyArray<Area>;
  /** Места соседей сверху и снизу среди всех записей сервиса; null — двигать некуда */
  readonly upTo: number | null;
  readonly downTo: number | null;
  /** Место записи среди всех записей сервиса: на него встаёт перетащенная сюда запись */
  readonly position: number;
  readonly onChange: (changes: TaskChanges) => void;
  readonly onRemove: () => void;
  readonly onDropTask: (id: string, position: number) => void;
}

/**
 * Запись плана или бага: флажок, текст с правкой на месте, перетаскивание и панель
 * при наведении — копирование текста, правка, наверх, выше, ниже, в другой сервис и удаление
 */
export function TaskRow({
  task,
  areas,
  upTo,
  downTo,
  position,
  onChange,
  onRemove,
  onDropTask,
}: TaskRowProps) {
  const editor = useRef<EditableTextHandle>(null);
  // Пока открыто поле правки, панель не перекрывает его
  const [editing, setEditing] = useState(false);
  const attach = useAddTaskImages();
  const addImages = (files: File[]) => attach.mutate({ id: task.id_, files });

  function onDrop(event: DragEvent) {
    const id = event.dataTransfer.getData(DRAG_TYPE);
    if (!id || id === task.id_) return;
    event.preventDefault();
    event.stopPropagation();
    onDropTask(id, position);
  }

  return (
    <li
      aria-label={task.text}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(DRAG_TYPE, task.id_);
        event.dataTransfer.effectAllowed = "move";
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes(DRAG_TYPE)) event.preventDefault();
      }}
      onDrop={onDrop}
      onPaste={(event) => pastedImages(event, addImages)}
      className="group/row relative flex items-start gap-1.5 rounded-md py-1 pr-1 pl-0.5 text-sm hover:bg-raised/40"
    >
      <GripVertical
        aria-hidden
        className="mt-1 size-4 shrink-0 cursor-grab text-faint opacity-0 group-hover/row:opacity-100"
      />
      <button
        type="button"
        role="checkbox"
        aria-checked={task.done}
        aria-label={task.done ? "Вернуть в работу" : "Отметить сделанным"}
        title={task.done ? "Вернуть в работу" : "Отметить сделанным"}
        onClick={() => onChange({ done: !task.done })}
        className={cn(
          "mt-0.5 inline-flex size-4.5 shrink-0 items-center justify-center rounded border transition-colors",
          task.done
            ? "border-success/60 bg-success/20 text-success"
            : "border-faint hover:border-accent",
        )}
      >
        {task.done ? <Check className="size-3.5" /> : null}
      </button>
      <div className="min-w-0 flex-1">
        <EditableText
          value={task.text}
          label="текст записи"
          onSave={(text) => onChange({ text })}
          editButton={false}
          ref={editor}
          onEditingChange={setEditing}
          className={cn("min-w-0 pt-px break-words", task.done && "text-muted line-through")}
        >
          <InlineCode text={task.text} />
        </EditableText>
        <TaskImages images={task.images} text={task.text} />
      </div>
      {editing ? null : (
        <RowActions
          task={task}
          areas={areas}
          upTo={upTo}
          downTo={downTo}
          attaching={attach.isPending}
          onEdit={() => editor.current?.edit()}
          onChange={onChange}
          onRemove={onRemove}
          onImages={addImages}
        />
      )}
    </li>
  );
}

interface RowActionsProps extends Pick<
  TaskRowProps,
  "task" | "areas" | "upTo" | "downTo" | "onChange" | "onRemove"
> {
  readonly attaching: boolean;
  readonly onEdit: () => void;
  readonly onImages: (files: File[]) => void;
}

/**
 * Панель действий записи: появляется при наведении и фокусе. Видимость задают только
 * наведение и фокус: скрытое поле выбора файла внутри панели на неё не влияет
 */
function RowActions({
  task,
  areas,
  upTo,
  downTo,
  attaching,
  onEdit,
  onChange,
  onRemove,
  onImages,
}: RowActionsProps) {
  const { words } = useBoard();
  return (
    <span
      role="toolbar"
      aria-label={`Действия: ${task.text}`}
      className={cn(
        // Панель лежит поверх строки и не меняет её высоту: при наведении ничего не прыгает
        "pointer-events-none absolute top-0.5 right-1 z-10 flex items-center gap-0.5 rounded-md border border-line bg-panel p-0.5 opacity-0 shadow-lg",
        "group-focus-within/row:pointer-events-auto group-focus-within/row:opacity-100",
        "group-hover/row:pointer-events-auto group-hover/row:opacity-100",
      )}
    >
      <IconButton
        label="Скопировать текст"
        size="sm"
        onClick={() =>
          copyWithNotice(task.text, "Текст скопирован", "Не удалось скопировать текст")
        }
      >
        <Copy className="size-3.5" />
      </IconButton>
      <IconButton label="Изменить текст" size="sm" onClick={onEdit}>
        <Pencil className="size-3.5" />
      </IconButton>
      <IconButton
        label="Наверх"
        size="sm"
        disabled={upTo === null}
        onClick={() => onChange({ position: 0 })}
      >
        <ChevronsUp className="size-3.5" />
      </IconButton>
      <IconButton
        label="Выше"
        size="sm"
        disabled={upTo === null}
        onClick={() => upTo !== null && onChange({ position: upTo })}
      >
        <ArrowUp className="size-3.5" />
      </IconButton>
      <IconButton
        label="Ниже"
        size="sm"
        disabled={downTo === null}
        onClick={() => downTo !== null && onChange({ position: downTo })}
      >
        <ArrowDown className="size-3.5" />
      </IconButton>
      <PickImages
        label={`Скриншот к записи: ${task.text}`}
        disabled={attaching}
        onFiles={onImages}
      />
      <select
        aria-label={words.move}
        value={task.area}
        onChange={(event) => onChange({ area: event.target.value })}
        className={SMALL_SELECT}
      >
        {areas.map((area) => (
          <option key={area.area} value={area.area}>
            {area.title}
          </option>
        ))}
      </select>
      <Confirm
        trigger={
          <IconButton label={`Удалить: ${task.text}`} size="sm">
            <Trash2 className="size-3.5" />
          </IconButton>
        }
        title="Удалить запись?"
        subject={task.text}
        description="Пропадёт вместе со скриншотами. Вернуть можно из уведомления сразу после удаления."
        confirmLabel="Удалить"
        onConfirm={onRemove}
      />
    </span>
  );
}
