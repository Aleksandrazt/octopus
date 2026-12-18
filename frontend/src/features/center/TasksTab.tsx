import { ChevronRight, Copy, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import {
  Button,
  Chip,
  InlineNotice,
  Input,
  ProgressBar,
  SearchInput,
  Select,
} from "@/components/ui";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/cn";
import { useStoredFlag } from "@/lib/useStoredFlag";

import { pastedImages, type Area, type Roadmap, type Task, type TaskKind } from "./api";
import { AreaIcon } from "./areas";
import {
  useAddTaskImages,
  useCreateTask,
  useExportMarkdown,
  useRemoveTask,
  useUpdateTask,
} from "./hooks";
import { PendingImages, PickImages } from "./TaskImages";
import { countTasks, groupByArea, matches, type AreaGroup } from "./tasks";
import { DRAG_TYPE, TaskRow } from "./TaskRow";
import { useOpenAreas } from "./useOpenAreas";

interface KindView {
  readonly noun: string;
  readonly placeholder: string;
  readonly doneLabel: string;
}

const KIND_VIEWS: Record<TaskKind, KindView> = {
  plan: {
    noun: "пункт",
    placeholder: "Что сделать, например «перенос заметок между папками»",
    doneLabel: "Сделано",
  },
  bug: {
    noun: "баг",
    placeholder: "Что сломалось; скриншот — Ctrl+V",
    doneLabel: "Исправлено",
  },
};

interface TasksTabProps {
  readonly roadmap: Roadmap;
  readonly kind: TaskKind;
}

/**
 * Планы или баги по сервисам: дерево сервисов, сделанное скрыто, порядок внутри сервиса
 * задаёт важность. Сверху быстрая запись в любой сервис
 */
export function TasksTab({ roadmap, kind }: TasksTabProps) {
  const [query, setQuery] = useState("");
  const [showDone, toggleDone] = useStoredFlag(`center.${kind}.showDone`, false);
  const open = useOpenAreas(kind);
  const groups = groupByArea(roadmap.areas, roadmap.tasks, kind);
  const counts = countTasks(groups.flatMap((group) => group.tasks));
  const searching = query.trim() !== "";
  const allAreas = roadmap.areas.map((area) => area.area);
  const allOpen = open.all(allAreas);
  const visible = groups
    .map((group) => ({
      ...group,
      shown: group.tasks.filter((task) => (showDone || !task.done) && matches(task, query)),
    }))
    .filter((group) => !searching || group.shown.length > 0);

  return (
    <div className="flex flex-col gap-4">
      <ProgressBar done={counts.done} total={counts.total} label={KIND_VIEWS[kind].doneLabel} />
      <QuickAdd kind={kind} areas={roadmap.areas} onAdded={open.expand} />
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          aria-label="Поиск"
          placeholder="Поиск"
          value={query}
          onValueChange={setQuery}
          clearable
          className="min-w-40 flex-1"
        />
        <Chip size="md" pressed={showDone} onClick={toggleDone} tone="success">
          Показать сделанное
        </Chip>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => (allOpen ? open.collapseAll() : open.expandAll(allAreas))}
        >
          {allOpen ? "Свернуть всё" : "Развернуть всё"}
        </Button>
        <ExportButton />
      </div>
      {visible.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">Ничего не нашлось</p>
      ) : (
        <ul aria-label="Сервисы" className="flex flex-col gap-1">
          {visible.map((group) => (
            <AreaBranch
              key={group.area.area}
              group={group}
              shown={group.shown}
              kind={kind}
              areas={roadmap.areas}
              expanded={searching || open.has(group.area.area)}
              onToggle={() => open.toggle(group.area.area)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

const LAST_AREA_KEY = "center.lastArea";

function readLastArea(fallback: string): string {
  try {
    return localStorage.getItem(LAST_AREA_KEY) ?? fallback;
  } catch {
    return fallback;
  }
}

/** Быстрая запись: сервис, текст и Enter; выбранный сервис запоминается до следующего раза */
function QuickAdd({
  kind,
  areas,
  onAdded,
}: {
  readonly kind: TaskKind;
  readonly areas: ReadonlyArray<Area>;
  readonly onAdded: (area: string) => void;
}) {
  const [area, setArea] = useState(() => readLastArea(areas[0]?.area ?? "general"));
  const [text, setText] = useState("");
  const [shots, setShots] = useState<File[]>([]);
  const create = useCreateTask();
  const attach = useAddTaskImages();
  const addShots = (files: File[]) => setShots((current) => [...current, ...files]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = text.trim();
    if (!value) return;
    let id: string;
    try {
      id = await create.mutateAsync({ kind, area, text: value });
    } catch {
      // Ошибку показывает мутация, текст остаётся для повтора
      return;
    }
    if (shots.length) attach.mutate({ id, files: shots });
    setShots([]);
    setText("");
    onAdded(area);
    try {
      localStorage.setItem(LAST_AREA_KEY, area);
    } catch {
      // Без хранилища выбор живёт до перезагрузки
    }
  }

  return (
    <form
      onSubmit={submit}
      aria-label="Быстрая запись"
      className="flex flex-wrap gap-2 sm:flex-nowrap"
    >
      <Select
        aria-label="Сервис"
        value={area}
        onChange={(event) => setArea(event.target.value)}
        className="w-full sm:w-44 sm:shrink-0"
      >
        {areas.map((item) => (
          <option key={item.area} value={item.area}>
            {item.title}
          </option>
        ))}
      </Select>
      <Input
        aria-label={`Новый ${KIND_VIEWS[kind].noun}`}
        placeholder={KIND_VIEWS[kind].placeholder}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onPaste={(event) => pastedImages(event, addShots)}
        className="min-w-0 flex-1"
      />
      <span className="flex items-center">
        <PickImages label="Прикрепить скриншот" onFiles={addShots} />
      </span>
      <Button type="submit" variant="primary" disabled={create.isPending || !text.trim()}>
        <Plus className="size-4" />
        Записать
      </Button>
      <PendingImages
        files={shots}
        onRemove={(index) => setShots((current) => current.filter((_, at) => at !== index))}
      />
    </form>
  );
}

interface AreaBranchProps {
  readonly group: AreaGroup;
  /** Записи под поиск и флажок «Показать сделанное» */
  readonly shown: ReadonlyArray<Task>;
  readonly kind: TaskKind;
  readonly areas: ReadonlyArray<Area>;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}

/** Ветка дерева: сервис со счётчиком открытых записей и, если развёрнут, его записи */
function AreaBranch({ group, shown, kind, areas, expanded, onToggle }: AreaBranchProps) {
  const update = useUpdateTask();
  const remove = useRemoveTask();
  const create = useCreateTask();
  const [dropping, setDropping] = useState(false);
  const open = group.counts.total - group.counts.done;
  const place = (task: Task) => group.tasks.indexOf(task);
  const neighbour = (task: Task | undefined) => (task ? place(task) : null);
  const move = (id: string, changes: { area?: string; position?: number }) =>
    update.mutate({ id, changes });

  function removeWithUndo(task: Task) {
    const position = place(task);
    remove.mutate(task.id_, {
      onSuccess: () =>
        toast("Удалено", {
          description: task.text,
          action: {
            label: "Вернуть",
            onClick: () =>
              create.mutate(
                { kind, area: task.area, text: task.text, position },
                {
                  onSuccess: (id) =>
                    task.done ? update.mutate({ id, changes: { done: true } }) : undefined,
                },
              ),
          },
        }),
    });
  }

  return (
    <li className="rounded-lg border border-transparent">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
          event.preventDefault();
          setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(event) => {
          setDropping(false);
          const id = event.dataTransfer.getData(DRAG_TYPE);
          if (id) move(id, { area: group.area.area });
        }}
        className={cn(
          "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-raised/60",
          dropping && "bg-accent/10 ring-1 ring-accent",
        )}
      >
        <ChevronRight
          aria-hidden
          className={cn("size-4 shrink-0 text-faint transition-transform", expanded && "rotate-90")}
        />
        <AreaIcon area={group.area.area} className="size-4 shrink-0 text-muted" />
        <span
          className={cn("min-w-0 flex-1 truncate", group.counts.total ? "text-ink" : "text-faint")}
        >
          {group.area.title}
        </span>
        {open ? (
          <span className="shrink-0 rounded-full bg-raised px-2 text-xs text-ink">{open}</span>
        ) : null}
        {group.counts.total ? (
          <span className="w-12 shrink-0 text-right text-xs text-faint tabular-nums">
            {group.counts.done}/{group.counts.total}
          </span>
        ) : null}
      </button>
      {expanded ? (
        <div className="mb-2 ml-6 border-l border-line pl-2">
          {shown.length ? (
            <ul aria-label={group.area.title} className="flex flex-col">
              {shown.map((task, index) => (
                <TaskRow
                  key={task.id_}
                  task={task}
                  areas={areas}
                  position={place(task)}
                  upTo={neighbour(shown[index - 1])}
                  downTo={neighbour(shown[index + 1])}
                  onChange={(changes) => update.mutate({ id: task.id_, changes })}
                  onRemove={() => removeWithUndo(task)}
                  onDropTask={(id, position) => move(id, { area: group.area.area, position })}
                />
              ))}
            </ul>
          ) : (
            <p className="px-2 py-1 text-xs text-faint">
              {group.counts.total ? "Всё сделано" : "Пока пусто"}
            </p>
          )}
          <AreaAdd kind={kind} area={group.area} />
        </div>
      ) : null}
    </li>
  );
}

/** Строка добавления в конец сервиса прямо в дереве */
function AreaAdd({ kind, area }: { readonly kind: TaskKind; readonly area: Area }) {
  const [text, setText] = useState("");
  const [shots, setShots] = useState<File[]>([]);
  const create = useCreateTask();
  const attach = useAddTaskImages();
  const addShots = (files: File[]) => setShots((current) => [...current, ...files]);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const value = text.trim();
        if (!value) return;
        create.mutate(
          { kind, area: area.area, text: value },
          {
            onSuccess: (id) => {
              if (shots.length) attach.mutate({ id, files: shots });
              setShots([]);
              setText("");
            },
          },
        );
      }}
      className="mt-1 flex flex-wrap items-center gap-1.5 px-1"
    >
      <Plus aria-hidden className="size-4 shrink-0 text-faint" />
      <input
        aria-label={`Добавить в «${area.title}»`}
        placeholder={`Добавить ${KIND_VIEWS[kind].noun}`}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onPaste={(event) => pastedImages(event, addShots)}
        className="h-7 min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-faint focus:outline-none"
      />
      <PendingImages
        files={shots}
        onRemove={(index) => setShots((current) => current.filter((_, at) => at !== index))}
      />
    </form>
  );
}

/** Копирует планы и баги в Markdown одним нажатием, без окна */
function ExportButton() {
  const exportMarkdown = useExportMarkdown();
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={exportMarkdown.isPending}
      onClick={() =>
        exportMarkdown.mutate(undefined, {
          onSuccess: async (markdown) => {
            try {
              await copyText(markdown);
              toast.success("Markdown скопирован");
            } catch (error) {
              toast.error((error as Error).message);
            }
          },
        })
      }
    >
      <Copy className="size-3.5" />
      Markdown
    </Button>
  );
}

export function TasksError({ message }: { readonly message: string }) {
  return <InlineNotice title="Командный центр не отвечает">{message}</InlineNotice>;
}
