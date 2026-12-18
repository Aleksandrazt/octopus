import { Bug, Check } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";

import { Chip, IconButton, InlineNotice, SearchInput } from "@/components/ui";
import { cn } from "@/lib/cn";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { BotPanel } from "@/features/telegram/BotPanel";

import type { LogEntry, LogKind, LogLevel, ServiceState } from "./api";
import { useCreateTask, useRoadmap, useServiceLog, useServiceStates } from "./hooks";
import { bugArea, formatMemory, formatMs, formatUptime, serviceTitle } from "./services";

const DEFAULT_SERVICE = "gateway";
const TELEGRAM = "telegram";
const LOG_LIMIT = 200;
const SEARCH_DELAY_MS = 300;

const KIND_FILTERS: ReadonlyArray<{ readonly key?: LogKind; readonly label: string }> = [
  { label: "Всё" },
  { key: "request", label: "Запросы" },
  { key: "event", label: "События" },
];
const LEVEL_FILTERS: ReadonlyArray<{ readonly key?: LogLevel; readonly label: string }> = [
  { label: "Любые" },
  { key: "warning", label: "Предупреждения и ошибки" },
  { key: "error", label: "Только ошибки" },
];
const LEVEL_TONES: Record<LogLevel, string> = {
  info: "bg-sky-400/70",
  warning: "bg-amber-400",
  error: "bg-red-400",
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

/**
 * Логи сервисов: сводка нагрузки и памяти по всем сервисам и журнал выбранного с отбором
 * по запросам, событиям, ошибкам и тексту. Выбор лежит в адресе, ссылкой можно поделиться
 */
export function LogsTab() {
  const [params, setParams] = useSearchParams();
  const service = params.get("service") ?? DEFAULT_SERVICE;
  const kind = (params.get("kind") as LogKind | null) ?? undefined;
  const level = (params.get("level") as LogLevel | null) ?? undefined;
  const query = params.get("q") ?? "";

  function set(name: string, value: string | undefined) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(name, value);
        else next.delete(name);
        return next;
      },
      { replace: true },
    );
  }

  const states = useServiceStates();
  return (
    <div className="flex flex-col gap-4">
      {states.isError ? (
        <InlineNotice title="Сводка не загрузилась">{states.error.message}</InlineNotice>
      ) : null}
      <ul
        aria-label="Сервисы"
        className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-2"
      >
        {(states.data ?? []).map((state) => (
          <ServiceCard
            key={state.service}
            state={state}
            selected={state.service === service}
            onSelect={() => set("service", state.service)}
          />
        ))}
      </ul>
      <section aria-label={`Журнал: ${serviceTitle(service)}`} className="flex flex-col gap-3">
        <h2 className="text-base font-semibold">{serviceTitle(service)}</h2>
        <SnapshotDetails state={states.data?.find((state) => state.service === service)} />
        {service === TELEGRAM ? <BotPanel /> : null}
        <div className="flex flex-col gap-2">
          <div role="group" aria-label="Вид записей" className="flex flex-wrap gap-1">
            {KIND_FILTERS.map((filter) => (
              <Chip
                key={filter.label}
                size="md"
                pressed={kind === filter.key}
                onClick={() => set("kind", filter.key)}
              >
                {filter.label}
              </Chip>
            ))}
            <span className="mx-1 hidden w-px self-stretch bg-line sm:block" aria-hidden />
            {LEVEL_FILTERS.map((filter) => (
              <Chip
                key={filter.label}
                size="md"
                tone={filter.key === "error" ? "danger" : "accent"}
                pressed={level === filter.key}
                onClick={() => set("level", filter.key)}
              >
                {filter.label}
              </Chip>
            ))}
          </div>
          <SearchInput
            aria-label="Поиск по журналу"
            placeholder="Путь, код ответа или текст, например /notes или 500"
            value={query}
            onValueChange={(value) => set("q", value)}
            clearable
          />
        </div>
        <Journal service={service} kind={kind} level={level} query={query} />
      </section>
    </div>
  );
}

function ServiceCard({
  state,
  selected,
  onSelect,
}: {
  readonly state: ServiceState;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const snapshot = state.snapshot;
  const failing = snapshot === null || snapshot.errorsTotal > 0;
  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className={cn(
          "flex w-full flex-col gap-1 rounded-lg border p-2.5 text-left text-xs transition-colors",
          selected ? "border-accent bg-accent/10" : "border-line bg-panel hover:border-faint",
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden
            className={cn(
              "size-2 shrink-0 rounded-full",
              snapshot === null ? "bg-red-400" : failing ? "bg-amber-400" : "bg-emerald-400",
            )}
          />
          <span className="truncate text-sm font-medium text-ink">
            {serviceTitle(state.service)}
          </span>
        </span>
        {snapshot ? (
          <span className="flex flex-wrap gap-x-2 text-muted tabular-nums">
            <span title="Память">{formatMemory(snapshot.memoryBytes)}</span>
            <span title="Запросов за минуту">{snapshot.requestsLastMinute}/мин</span>
            {snapshot.errorsTotal ? (
              <span className="text-red-300">ошибок {snapshot.errorsTotal}</span>
            ) : null}
          </span>
        ) : (
          <span className="truncate text-red-300">{state.error}</span>
        )}
      </button>
    </li>
  );
}

/** Подробности нагрузки выбранного сервиса строкой показателей */
function SnapshotDetails({ state }: { readonly state: ServiceState | undefined }) {
  if (!state) return null;
  if (!state.snapshot) {
    return <InlineNotice title="Нет данных наблюдения">{state.error}</InlineNotice>;
  }
  const s = state.snapshot;
  const facts: ReadonlyArray<[string, string]> = [
    ["Память", formatMemory(s.memoryBytes)],
    ["Пик памяти", formatMemory(s.peakMemoryBytes)],
    ["Процессор", s.cpuPercent === null ? "—" : `${s.cpuPercent}%`],
    ["Потоки", String(s.threads)],
    ["Запросов за минуту", String(s.requestsLastMinute)],
    ["Всего запросов", String(s.requestsTotal)],
    ["Ответ в среднем", formatMs(s.averageMs)],
    ["95% ответов быстрее", formatMs(s.p95Ms)],
    ["Ошибки", String(s.errorsTotal)],
    ["Предупреждения", String(s.warningsTotal)],
    ["Работает", formatUptime(s.uptimeSeconds)],
  ];
  return (
    <dl className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2">
      {facts.map(([label, value]) => (
        <div key={label} className="rounded-md bg-raised/50 px-2.5 py-1.5">
          <dt className="truncate text-xs text-faint">{label}</dt>
          <dd className="text-sm text-ink tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Journal({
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
          entry.level === "error" && "text-red-300",
        )}
      >
        {entry.text}
      </span>
      {entry.level === "info" ? null : <BugButton entry={entry} service={service} />}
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
        text: `${dateTimeFormat.format(entry.at)} · ${serviceTitle(service)}: ${entry.text}`.slice(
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
