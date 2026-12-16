import {
  CheckCircle2,
  Circle,
  CircleAlert,
  ClipboardCopy,
  Hand,
  Loader2,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Confirm } from "@/components/ui/Dialog";
import { Field, Input, Textarea } from "@/components/ui/Field";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/cn";

import { FINISHED_STATUSES, PAUSE_TITLES, STEP_IDS } from "./runOptions";
import { reviewGateState, type StageState, stepState } from "./runStages";
import { type Run, resultNumbers, resultText } from "./runsApi";
import { RunStatusBadge } from "./RunStatusBadge";
import { useCompletion, useDecision, useRequestReview, useRun } from "./runsHooks";

const STAGE_ICONS = {
  done: { icon: CheckCircle2, tone: "text-emerald-400" },
  active: { icon: Loader2, tone: "animate-spin text-sky-300" },
  waiting: { icon: Hand, tone: "text-amber-300" },
  failed: { icon: CircleAlert, tone: "text-red-400" },
  pending: { icon: Circle, tone: "text-faint" },
} as const satisfies Record<StageState, { icon: LucideIcon; tone: string }>;

/** Ход запуска: ветка и реализация, ревью и проверки, твоя проверка, черновики, PR */
export function RunView({ runId }: { readonly runId: string }) {
  const run = useRun(runId);

  if (run.isPending) return <p className="p-6 text-sm text-muted">Загрузка запуска…</p>;
  if (run.isError) {
    return (
      <p role="alert" className="p-6 text-sm text-red-300">
        {run.error.message}
      </p>
    );
  }
  const data = run.data;
  const taskId = data.taskId;
  const finished = FINISHED_STATUSES.includes(data.status);
  const title = data.title || resultText(data, STEP_IDS.implementation, "title");
  const branch =
    resultText(data, STEP_IDS.drafts, "branch") ??
    resultText(data, STEP_IDS.implementation, "branch");

  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-4 p-4 md:p-6">
      <header className="flex flex-col gap-1">
        <span className="flex items-center gap-2 text-xs text-faint">
          <RunStatusBadge status={data.status} />
          {taskId ? (
            <Link to={`/development/tasks/${taskId}`} className="text-accent hover:underline">
              Задача #{taskId}
            </Link>
          ) : null}
        </span>
        <h1 className="text-lg font-semibold">{title ?? "Запуск разработки"}</h1>
        {branch ? <p className="font-mono text-xs text-muted">{branch}</p> : null}
      </header>

      {data.error && data.pause !== "development_review" ? (
        <p
          role="alert"
          className="rounded-lg border border-red-400/30 bg-red-950/40 p-3 text-sm text-red-200 whitespace-pre-wrap"
        >
          {data.error}
        </p>
      ) : null}

      <ol className="flex flex-col gap-3">
        <Stage title="Ветка и реализация" state={stepState(data, STEP_IDS.implementation)}>
          <ResultBlock
            label="Что сделано"
            text={resultText(data, STEP_IDS.implementation, "summary")}
          />
          <ResultBlock
            label="Worktree"
            text={resultText(data, STEP_IDS.implementation, "worktree")}
            mono
          />
        </Stage>
        <Stage title="Ревью и проверки" state={stepState(data, STEP_IDS.review)}>
          <ReviewResult run={data} />
        </Stage>
        <Stage title="Твоя проверка" state={reviewGateState(data)}>
          <ResultBlock
            label="Как проверить"
            text={resultText(data, STEP_IDS.review, "manual_test")}
          />
          {data.pause === "development_review" ? <ReviewActions runId={data.id} /> : null}
        </Stage>
        <Stage title="Черновики коммита и PR" state={stepState(data, STEP_IDS.drafts)}>
          <CopyBlock
            label="Сообщение коммита"
            text={resultText(data, STEP_IDS.drafts, "message")}
          />
          <CopyBlock label="Описание PR" text={resultText(data, STEP_IDS.drafts, "description")} />
        </Stage>
        <Stage title="PR и закрытие задачи" state={finished ? "waiting" : "pending"}>
          {finished ? <CompletionForm runId={data.id} /> : null}
        </Stage>
      </ol>

      {data.status === "waiting_for_input" && data.pause && data.pause !== "development_review" ? (
        <PauseActions run={data} />
      ) : null}
    </article>
  );
}

function Stage({
  title,
  state,
  children,
}: {
  readonly title: string;
  readonly state: StageState;
  readonly children?: ReactNode;
}) {
  const { icon: Icon, tone } = STAGE_ICONS[state];
  return (
    <li
      aria-label={title}
      data-state={state}
      className={cn(
        "flex gap-3 rounded-lg border p-3",
        state === "waiting" ? "border-amber-400/40 bg-amber-500/5" : "border-line bg-panel/50",
      )}
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", tone)} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <h2 className="text-sm font-medium">{title}</h2>
        {children}
      </div>
    </li>
  );
}

function ResultBlock({
  label,
  text,
  mono = false,
}: {
  readonly label: string;
  readonly text: string | null;
  readonly mono?: boolean;
}) {
  if (!text) return null;
  return (
    <div className="text-sm">
      <p className="text-xs text-faint">{label}</p>
      <p className={cn("break-words whitespace-pre-wrap", mono && "font-mono text-xs")}>{text}</p>
    </div>
  );
}

function CopyBlock({ label, text }: { readonly label: string; readonly text: string | null }) {
  if (!text) return null;
  return (
    <div className="text-sm">
      <p className="mb-1 flex items-center gap-2 text-xs text-faint">
        {label}
        <button
          type="button"
          className="inline-flex items-center gap-1 text-accent hover:underline"
          onClick={() =>
            void copyText(text).then(
              () => toast.success(`${label}: скопировано`),
              () => toast.error("Не удалось скопировать"),
            )
          }
        >
          <ClipboardCopy className="size-3" /> Копировать
        </button>
      </p>
      <pre className="overflow-x-auto rounded-md bg-canvas p-2 font-mono text-xs whitespace-pre-wrap">
        {text}
      </pre>
    </div>
  );
}

function ReviewResult({ run }: { readonly run: Run }) {
  const codes = resultNumbers(run, STEP_IDS.review, "check_exit_codes");
  const result = run.completed[STEP_IDS.review]?.result as Record<string, unknown> | undefined;
  const attempts = typeof result?.attempts === "number" ? result.attempts : null;
  return (
    <>
      <ResultBlock label="Ревью" text={resultText(run, STEP_IDS.review, "review")} />
      {codes.length ? (
        <p className="text-xs text-muted">
          Проверки:{" "}
          {codes.map((code, index) => (
            <span key={index} className={code ? "text-red-300" : "text-emerald-300"}>
              {index ? ", " : ""}№{index + 1} — {code ? `код ${code}` : "ок"}
            </span>
          ))}
        </p>
      ) : null}
      {attempts !== null ? <p className="text-xs text-muted">Попыток: {attempts}</p> : null}
    </>
  );
}

/** Решения на ручной проверке: одобрить, вернуть с замечаниями, отменить */
function ReviewActions({ runId }: { readonly runId: string }) {
  const decide = useDecision(runId);
  const review = useRequestReview(runId);
  const [feedback, setFeedback] = useState("");
  // Новый UUID после успешной отправки: повтор после сбоя попадёт в ту же проверку
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const busy = decide.isPending || review.isPending;

  return (
    <div className="flex flex-col gap-2">
      <Field label="Замечания" hint="Что исправить перед повторной проверкой">
        {(control) => (
          <Textarea
            {...control}
            value={feedback}
            onChange={(event) => setFeedback(event.target.value)}
          />
        )}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy} onClick={() => decide.mutate("approve")}>
          Одобрить и подготовить PR
        </Button>
        <Button
          disabled={busy || !feedback.trim()}
          onClick={() =>
            review.mutate(
              { requestId, feedback: feedback.trim() },
              {
                onSuccess: () => {
                  setFeedback("");
                  setRequestId(crypto.randomUUID());
                },
              },
            )
          }
        >
          Вернуть с замечаниями
        </Button>
        <CancelButton disabled={busy} onConfirm={() => decide.mutate("cancel")} />
      </div>
    </div>
  );
}

function CancelButton({
  disabled,
  onConfirm,
}: {
  readonly disabled: boolean;
  readonly onConfirm: () => void;
}) {
  return (
    <Confirm
      trigger={
        <Button variant="ghost" disabled={disabled}>
          Отменить запуск
        </Button>
      }
      title="Отменить запуск?"
      description="Сценарий завершится. Worktree и ветка запуска останутся для ручного разбора."
      confirmLabel="Отменить запуск"
      onConfirm={onConfirm}
    />
  );
}

/** Пауза после ошибки или конфликта: повторить проверку, продолжить или отменить */
function PauseActions({ run }: { readonly run: Run }) {
  const decide = useDecision(run.id);
  const review = useRequestReview(run.id);
  const [feedback, setFeedback] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  const files = Array.isArray(run.pauseData?.files) ? (run.pauseData.files as unknown[]) : [];
  const busy = decide.isPending || review.isPending;
  const canRetryReview = STEP_IDS.implementation in run.completed && run.pause === "manual_action";

  return (
    <section
      aria-label={PAUSE_TITLES[run.pause ?? "manual_action"]}
      className="flex flex-col gap-2 rounded-lg border border-amber-400/40 bg-amber-500/5 p-3"
    >
      <h2 className="flex items-center gap-2 text-sm font-medium">
        <Hand className="size-4 text-amber-300" /> {PAUSE_TITLES[run.pause ?? "manual_action"]}
      </h2>
      {files.length ? (
        <ul className="font-mono text-xs text-muted">
          {files.map((file) => (
            <li key={String(file)}>{String(file)}</li>
          ))}
        </ul>
      ) : null}
      {canRetryReview ? (
        <Field label="Замечания для исправления">
          {(control) => (
            <Textarea
              {...control}
              value={feedback}
              onChange={(event) => setFeedback(event.target.value)}
            />
          )}
        </Field>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {canRetryReview ? (
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => review.mutate({ requestId, feedback: feedback.trim() })}
          >
            Повторить проверку
          </Button>
        ) : (
          <Button variant="primary" disabled={busy} onClick={() => decide.mutate("resolved")}>
            Готово, продолжить
          </Button>
        )}
        <CancelButton disabled={busy} onConfirm={() => decide.mutate("cancel")} />
      </div>
    </section>
  );
}

/** Ссылка на PR даёт текст для ручного закрытия задачи в Битрикс24 */
function CompletionForm({ runId }: { readonly runId: string }) {
  const completion = useCompletion(runId);
  const [url, setUrl] = useState("");
  const valid = /^https?:\/\/\S+$/u.test(url.trim());
  return (
    <div className="flex flex-col gap-2">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) completion.mutate(url.trim());
        }}
      >
        <Field label="Ссылка на PR" className="min-w-60 flex-1">
          {(control) => (
            <Input
              {...control}
              type="url"
              value={url}
              placeholder="https://github.com/…/pull/42"
              onChange={(event) => setUrl(event.target.value)}
            />
          )}
        </Field>
        <Button type="submit" disabled={!valid || completion.isPending}>
          Текст для задачи
        </Button>
      </form>
      <CopyBlock label="Текст закрытия задачи" text={completion.data ?? null} />
    </div>
  );
}
