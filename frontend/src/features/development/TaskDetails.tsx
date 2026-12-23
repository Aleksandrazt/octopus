import { format } from "date-fns";
import { ru } from "date-fns/locale/ru";
import { ArrowLeft, CloudOff, MessageSquare } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";

import { HttpError } from "@/api/http";
import { cn } from "@/lib/cn";
import { InlineNotice, PageTitle, StatePanel } from "@/components/ui";

import type { Project, TaskComment, TaskQueue } from "./api";
import { BbText } from "./BbText";
import { ClaudeBriefForm } from "./ClaudeBriefForm";
import { CommentFiles } from "./CommentFiles";
import { DeadlineBadge } from "./DeadlineBadge";
import { useTask, useTaskComments } from "./hooks";
import { PRIORITY_LABELS, STATUS_LABELS } from "./options";
import { QueuePicker } from "./TaskQueue";

const TASK_NOT_FOUND_STATUS = 404;

/** Заголовок ошибки карточки: чужую или удалённую задачу открывать повторно бесполезно */
function taskErrorTitle(error: unknown): string {
  return error instanceof HttpError && error.status === TASK_NOT_FOUND_STATUS
    ? "Задача не найдена"
    : "Задача не загрузилась";
}

interface TaskDetailsProps {
  readonly taskId: number;
  /** Своя очередь задачи; хранится только в Octopus */
  readonly queue: TaskQueue | null;
  readonly projects: ReadonlyArray<Project>;
  /** Параметры адреса списка, чтобы «Назад» вернул те же фильтры */
  readonly search: string;
}

/** Карточка задачи: сведения, описание, комментарии и выбор того, что передать в Claude */
export function TaskDetails({ taskId, queue, projects, search }: TaskDetailsProps) {
  const task = useTask(taskId);
  const comments = useTaskComments(taskId);
  const [includeDescription, setIncludeDescription] = useState(true);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());

  const toggleComment = (id: number) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  if (task.isPending) return <p className="p-6 text-sm text-muted">Загрузка задачи…</p>;
  if (task.isError) {
    return (
      <StatePanel icon={CloudOff} tone="error" title={taskErrorTitle(task.error)}>
        {task.error.message}
      </StatePanel>
    );
  }
  const data = task.data;
  const now = new Date();
  const items = comments.data ?? [];

  return (
    <article className="@container mx-auto flex max-w-3xl flex-col gap-5 p-4 md:p-6">
      <Link
        to={{ pathname: "/development/tasks", search }}
        className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink lg:hidden"
      >
        <ArrowLeft className="size-4" /> К списку
      </Link>
      <header className="flex flex-col gap-2">
        <span className="text-xs text-faint tabular-nums">Задача #{data.id}</span>
        <PageTitle variant="compact" className="leading-snug">
          {data.title}
        </PageTitle>
        <QueuePicker taskId={data.id} queue={queue} />
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm @lg:grid-cols-[auto_1fr_auto_1fr]">
          <Meta label="Статус">
            {data.status === null ? "—" : (STATUS_LABELS[data.status] ?? data.status)}
          </Meta>
          <Meta label="Приоритет">
            {data.priority === null ? "—" : (PRIORITY_LABELS[data.priority] ?? data.priority)}
          </Meta>
          <Meta label="Срок">
            {data.deadline ? <DeadlineBadge deadline={data.deadline} now={now} /> : "не задан"}
          </Meta>
          <Meta label="Проект">{data.groupName ?? "без проекта"}</Meta>
          <Meta label="Постановщик">{data.creator?.name || "—"}</Meta>
          <Meta label="Исполнитель">{data.responsible?.name || "—"}</Meta>
        </dl>
      </header>

      <section aria-labelledby="task-description" className="flex flex-col gap-2">
        <SelectableTitle
          id="task-description"
          title="Описание"
          checked={includeDescription}
          onChange={setIncludeDescription}
          checkLabel="Передать описание"
        />
        {data.description ? (
          <BbText
            text={data.description}
            className="rounded-lg border border-line bg-panel/60 p-3 text-sm break-words whitespace-pre-wrap"
          />
        ) : (
          <p className="text-sm text-faint">Описания нет.</p>
        )}
      </section>

      <section aria-labelledby="task-comments" className="flex flex-col gap-2">
        <h2 id="task-comments" className="flex items-center gap-2 text-sm font-medium">
          <MessageSquare className="size-4 text-faint" />
          Комментарии
          {items.length ? <span className="text-faint">{items.length}</span> : null}
          {items.length ? (
            <button
              type="button"
              className="ml-auto text-xs font-normal text-accent hover:underline"
              onClick={() =>
                setSelected(
                  selected.size === items.length ? new Set() : new Set(items.map((c) => c.id)),
                )
              }
            >
              {selected.size === items.length ? "Снять все" : "Выбрать все"}
            </button>
          ) : null}
        </h2>
        {comments.isPending ? <p className="text-sm text-muted">Загрузка комментариев…</p> : null}
        {comments.isError ? <InlineNotice>{comments.error.message}</InlineNotice> : null}
        {comments.data && !items.length ? (
          <p className="text-sm text-faint">Комментариев нет.</p>
        ) : null}
        <ol className="flex flex-col gap-2">
          {items.map((comment) => (
            <li key={comment.id}>
              <CommentCard
                comment={comment}
                checked={selected.has(comment.id)}
                onToggle={() => toggleComment(comment.id)}
              />
            </li>
          ))}
        </ol>
      </section>

      <ClaudeBriefForm
        task={data}
        projects={projects}
        includeDescription={includeDescription}
        comments={items.filter((comment) => selected.has(comment.id))}
      />
    </article>
  );
}

function Meta({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <>
      <dt className="text-faint">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

interface SelectableTitleProps {
  readonly id: string;
  readonly title: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly checkLabel: string;
}

function SelectableTitle({ id, title, checked, onChange, checkLabel }: SelectableTitleProps) {
  return (
    <div className="flex items-center gap-2">
      <h2 id={id} className="text-sm font-medium">
        {title}
      </h2>
      <label className="ml-auto flex items-center gap-1.5 text-xs text-muted">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          className="accent-accent"
        />
        {checkLabel}
      </label>
    </div>
  );
}

interface CommentCardProps {
  readonly comment: TaskComment;
  readonly checked: boolean;
  readonly onToggle: () => void;
}

function CommentCard({ comment, checked, onToggle }: CommentCardProps) {
  const author = comment.authorName || "Без имени";
  return (
    <div
      className={cn(
        "flex gap-3 rounded-lg border p-3 transition-colors",
        checked ? "border-accent/60 bg-accent/5" : "border-line bg-panel/40",
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={onToggle}
        aria-label={`Передать комментарий ${author}`}
        className="mt-1 accent-accent"
      />
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex flex-wrap items-baseline gap-x-2 text-xs">
          <span className="font-medium text-ink">{author}</span>
          {comment.createdAt ? (
            <time className="text-faint" dateTime={comment.createdAt.toISOString()}>
              {format(comment.createdAt, "d MMM yyyy, HH:mm", { locale: ru })}
            </time>
          ) : null}
        </div>
        {comment.text ? <BbText text={comment.text} /> : null}
        <CommentFiles files={comment.files} />
      </div>
    </div>
  );
}
