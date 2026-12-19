import { Bug, Check } from "lucide-react";
import { useNavigate } from "react-router";
import { toast } from "sonner";

import { ServiceGate } from "@/api/ServiceGate";
import { IconButton, InlineNotice } from "@/components/ui";
import { cn } from "@/lib/cn";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

import type { LogEntry, LogKind, LogLevel } from "./api";
import { useCreateTask, useRoadmap, useServiceLog } from "./hooks";
import { bugArea, decodeLogText, serviceTitle } from "./services";

/** Сколько последних строк журнала показывать */
const LOG_LIMIT = 200;
/** Пауза в наборе поиска, после которой журнал перечитывается */
const SEARCH_DELAY_MS = 300;

const LEVEL_TONES: Record<LogLevel, string> = {
  info: "bg-info/70",
  warning: "bg-warning",
  error: "bg-danger",
};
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
export function Journal({
  service,
  kind,
  level,
  query,
}: {
  readonly service: string;
  readonly kind?: LogKind;
  readonly level?: LogLevel;
  readonly query: string;
}) {
  const debounced = useDebouncedValue(query, SEARCH_DELAY_MS);
  const log = useServiceLog(service, { kind, level, query: debounced, limit: LOG_LIMIT });
  if (log.isError) {
    return <InlineNotice title="Журнал не загрузился">{log.error.message}</InlineNotice>;
  }
  if (!log.data) return <p className="text-sm text-faint">Загрузка…</p>;
  if (log.data.length === 0) {
    return (
      <p className="text-sm text-faint">
        Записей нет. Журнал живёт в памяти сервиса и после перезапуска начинается заново.
      </p>
    );
  }
  return (
    <ul
      aria-label="Записи журнала"
      className="flex flex-col divide-y divide-line overflow-hidden rounded-lg border border-line"
    >
      {log.data.map((entry, index) => (
        <JournalRow key={`${entry.at.getTime()}-${index}`} entry={entry} service={service} />
      ))}
    </ul>
  );
}

function JournalRow({ entry, service }: { readonly entry: LogEntry; readonly service: string }) {
  return (
    <li className="group flex items-start gap-2.5 px-3 py-1.5 text-sm">
      <span
        aria-label={entry.level}
        className={cn("mt-1.5 size-2 shrink-0 rounded-full", LEVEL_TONES[entry.level])}
      />
      <time
        className="w-16 shrink-0 font-mono text-xs leading-5 text-faint"
        dateTime={entry.at.toISOString()}
        title={dateTimeFormat.format(entry.at)}
      >
        {timeFormat.format(entry.at)}
      </time>
      <span
        className={cn(
          "min-w-0 flex-1 break-words",
          entry.kind === "request" && "font-mono text-xs leading-5",
          entry.level === "error" && "text-danger",
        )}
      >
        {decodeLogText(entry.text)}
      </span>
      {entry.level === "info" ? null : (
        // Баги ведёт Roadmap: без него кнопки нет и запросов к нему тоже
        <ServiceGate service="roadmap">
          <BugButton entry={entry} service={service} />
        </ServiceGate>
      )}
    </li>
  );
}

const BUG_TEXT_LIMIT = 2000;

/** Одним нажатием записывает ошибку из журнала в баги сервиса, к которому она относится */
function BugButton({ entry, service }: { readonly entry: LogEntry; readonly service: string }) {
  const roadmap = useRoadmap();
  const create = useCreateTask();
  const navigate = useNavigate();
  const areas = roadmap.data?.areas;
  if (!areas) return null;
  const area = bugArea(service, entry.path, new Set(areas.map((item) => item.area)));
  const title = areas.find((item) => item.area === area)?.title ?? area;
  const record = () =>
    create.mutate(
      {
        kind: "bug",
        area,
        text: `${dateTimeFormat.format(entry.at)} · ${serviceTitle(service)}: ${decodeLogText(entry.text)}`.slice(
          0,
          BUG_TEXT_LIMIT,
        ),
      },
      {
        onSuccess: () =>
          toast.success(`Записано в баги «${title}»`, {
            action: { label: "Открыть", onClick: () => void navigate("/center/bugs") },
          }),
      },
    );
  return (
    <IconButton
      label={create.isSuccess ? `Уже в багах «${title}»` : `В баги «${title}»`}
      size="sm"
      disabled={create.isPending || create.isSuccess}
      onClick={record}
      className="opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
    >
      {create.isSuccess ? <Check className="size-3.5" /> : <Bug className="size-3.5" />}
    </IconButton>
  );
}
