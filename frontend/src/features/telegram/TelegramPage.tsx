import {
  AlertTriangle,
  Link2,
  type LucideIcon,
  MousePointerClick,
  Send,
  ShieldOff,
  Terminal,
  Upload,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import { SECTIONS } from "@/app/sections";
import { Button } from "@/components/ui/Button";
import { Field, Textarea } from "@/components/ui/Field";
import { SectionIcon } from "@/components/ui/SectionIcon";
import { cn } from "@/lib/cn";

import { telegramApi, type BotStatus, type EventKind, type JournalEntry } from "./api";
import { useJournal, useLiveBotStatus, useSendToTelegram } from "./hooks";

const timeFormat = new Intl.DateTimeFormat("ru-RU", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const dateTimeFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

interface KindView {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly tone: string;
}

/** Как показать вид события журнала */
const KIND_VIEWS: Record<EventKind, KindView> = {
  command: { label: "Команда", icon: Terminal, tone: "text-sky-300" },
  button: { label: "Кнопка", icon: MousePointerClick, tone: "text-sky-300" },
  shared: { label: "Из приложения", icon: Upload, tone: "text-emerald-300" },
  ignored: { label: "Чужой", icon: ShieldOff, tone: "text-amber-300" },
  error: { label: "Ошибка", icon: AlertTriangle, tone: "text-red-300" },
  connected: { label: "Связь", icon: Link2, tone: "text-emerald-300" },
};

/** Раздел «Telegram»: состояние бота, пробное сообщение и журнал работы */
export function TelegramPage() {
  const status = useLiveBotStatus();
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <SectionIcon section={SECTIONS.telegram} />
        <span className="text-sm font-medium">{SECTIONS.telegram.title}</span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-6 md:px-8">
          {status.isPending ? <p className="text-sm text-faint">Узнаю, что с ботом…</p> : null}
          {status.isError ? (
            <p role="alert" className="text-sm text-red-300">
              Сервис бота не отвечает: {status.error.message}
            </p>
          ) : null}
          {status.data ? <StatusCard status={status.data} /> : null}
          {status.data && !status.data.configured ? <SetupSteps /> : null}
          {status.data?.configured ? <TestMessage /> : null}
          <Journal />
        </div>
      </div>
    </div>
  );
}

function StatusCard({ status }: { readonly status: BotStatus }) {
  const working = status.configured && status.error === null;
  const state = working ? "Работает" : status.configured ? "Сбой связи" : "Не настроен";
  return (
    <section
      aria-label="Состояние бота"
      className="flex flex-col gap-2 rounded-lg border border-line bg-panel p-4"
    >
      <div className="flex flex-wrap items-center gap-3">
        <span
          className={cn(
            "size-2.5 rounded-full",
            working ? "bg-emerald-400" : status.configured ? "bg-red-400" : "bg-amber-400",
          )}
          aria-hidden
        />
        <span className="font-medium">{state}</span>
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
      {status.error ? (
        <p role="alert" className="text-sm text-red-300">
          {status.error}
        </p>
      ) : null}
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

function Journal() {
  const journal = useJournal();
  return (
    <section aria-label="Журнал" className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2">
        <h2 className="text-base font-semibold">Журнал</h2>
        <span className="text-xs text-faint">
          последние события, обновляется сам; после перезапуска сервиса начинается заново
        </span>
      </div>
      {journal.isError ? (
        <p role="alert" className="text-sm text-red-300">
          Журнал не загрузился: {journal.error.message}
        </p>
      ) : null}
      {journal.data?.length === 0 ? (
        <p className="text-sm text-faint">Пока ничего не происходило</p>
      ) : null}
      {journal.data?.length ? (
        <ul className="flex flex-col divide-y divide-line rounded-lg border border-line">
          {journal.data.map((entry, index) => (
            <JournalRow key={`${entry.at.getTime()}-${index}`} entry={entry} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function JournalRow({ entry }: { readonly entry: JournalEntry }) {
  const view = KIND_VIEWS[entry.kind];
  const Icon = view.icon;
  return (
    <li className="flex items-start gap-3 px-3 py-2 text-sm">
      <time
        className="w-16 shrink-0 font-mono text-xs leading-5 text-faint"
        dateTime={entry.at.toISOString()}
        title={dateTimeFormat.format(entry.at)}
      >
        {timeFormat.format(entry.at)}
      </time>
      <span className={cn("flex w-32 shrink-0 items-center gap-1.5 text-xs leading-5", view.tone)}>
        <Icon className="size-3.5" aria-hidden />
        {view.label}
      </span>
      <span className="min-w-0 break-words">{entry.text}</span>
    </li>
  );
}
