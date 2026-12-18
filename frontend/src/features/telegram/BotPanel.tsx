import { Send } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import { Button, Field, InlineNotice, Textarea } from "@/components/ui";
import { cn } from "@/lib/cn";

import { telegramApi, type BotStatus } from "./api";
import { useLiveBotStatus, useSendToTelegram } from "./hooks";

const dateTimeFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/**
 * Бот Telegram в командном центре: состояние, как подключить и пробное сообщение.
 * События бота лежат в общем журнале сервиса telegram рядом с этой панелью
 */
export function BotPanel() {
  const status = useLiveBotStatus();
  return (
    <div className="flex flex-col gap-4">
      {status.isPending ? <p className="text-sm text-faint">Узнаю, что с ботом…</p> : null}
      {status.isError ? (
        <InlineNotice>Сервис бота не отвечает: {status.error.message}</InlineNotice>
      ) : null}
      {status.data ? <StatusCard status={status.data} /> : null}
      {status.data && !status.data.configured ? <SetupSteps /> : null}
      {status.data?.configured ? <TestMessage /> : null}
    </div>
  );
}

/** Состояние бота для карточки: работает, настроен, но без связи, или не настроен */
type BotState = "working" | "broken" | "unconfigured";

const BOT_STATES: Record<BotState, { readonly label: string; readonly dot: string }> = {
  working: { label: "Работает", dot: "bg-emerald-400" },
  broken: { label: "Сбой связи", dot: "bg-danger" },
  unconfigured: { label: "Не настроен", dot: "bg-amber-400" },
};

function botState(status: BotStatus): BotState {
  if (!status.configured) {
    return "unconfigured";
  }
  return status.error === null ? "working" : "broken";
}

function StatusCard({ status }: { readonly status: BotStatus }) {
  const state = botState(status);
  const working = state === "working";
  return (
    <section
      aria-label="Состояние бота"
      className="flex flex-col gap-2 rounded-lg border border-line bg-panel p-4"
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className={cn("size-2.5 rounded-full", BOT_STATES[state].dot)} aria-hidden />
        <span className="font-medium">{BOT_STATES[state].label}</span>
        {status.username ? (
          <a
            className="text-sm text-sky-300 hover:underline"
            href={`https://t.me/${status.username}`}
            target="_blank"
            rel="noreferrer"
          >
            @{status.username}
          </a>
        ) : null}
        {status.polledAt ? (
          <span className="ml-auto text-xs text-faint">
            Telegram отвечал {dateTimeFormat.format(status.polledAt)}
          </span>
        ) : null}
      </div>
      {status.error ? <InlineNotice>{status.error}</InlineNotice> : null}
      {working ? (
        <p className="text-sm text-muted">
          Бот отвечает только пользователям из записи <code>telegram.allowed_users</code>. На
          телефоне открой бота и нажми «Старт» или отправь <code>/start</code>: появится меню.
        </p>
      ) : null}
    </section>
  );
}

function SetupSteps() {
  return (
    <section aria-label="Как настроить" className="flex flex-col gap-2 text-sm text-muted">
      <h2 className="text-base font-semibold text-ink">Как подключить бота</h2>
      <ol className="list-decimal space-y-1 pl-5">
        <li>
          Создай бота у <code>@BotFather</code> командой <code>/newbot</code> и скопируй токен.
        </li>
        <li>
          Узнай свой числовой id, например у <code>@userinfobot</code>.
        </li>
        <li>
          В разделе{" "}
          <Link className="text-sky-300 hover:underline" to="/credentials">
            «Учётные данные»
          </Link>{" "}
          создай запись «Токен» с ключом <code>telegram.bot_token</code> и запись «Произвольная» с
          ключом <code>telegram.allowed_users</code> и твоим id. У обеих в «Доступ сервисам» отметь{" "}
          <code>telegram</code>.
        </li>
        <li>
          Подожди до 30 секунд: бот подхватит записи сам. Затем напиши ему <code>/start</code>.
        </li>
      </ol>
    </section>
  );
}

function TestMessage() {
  const [text, setText] = useState("");
  const send = useSendToTelegram(() => telegramApi.sendText(text));
  const blank = text.trim() === "";
  return (
    <form
      aria-label="Пробное сообщение"
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!blank) {
          send.mutate(undefined, { onSuccess: () => setText("") });
        }
      }}
    >
      <Field label="Сообщение в бота">
        {(control) => (
          <Textarea
            {...control}
            rows={2}
            maxLength={4000}
            placeholder="Например: проверка связи"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        )}
      </Field>
      <Button
        type="submit"
        variant="primary"
        className="self-end"
        disabled={blank || send.isPending}
      >
        <Send className="size-4" />
        {send.isPending ? "Отправляю…" : "Отправить"}
      </Button>
    </form>
  );
}
