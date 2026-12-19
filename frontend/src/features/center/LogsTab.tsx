import { useSearchParams } from "react-router";

import { Slot } from "@/app/Slot";
import { Chip, InlineNotice, SearchInput } from "@/components/ui";
import { cn } from "@/lib/cn";

import { LOG_KINDS, LOG_LEVELS, type LogKind, type LogLevel, type ServiceState } from "./api";
import { useServiceStates } from "./hooks";
import { formatMemory, formatMs, formatUptime, serviceTitle } from "./services";
import { Journal } from "./LogJournal";

const DEFAULT_SERVICE = "gateway";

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

/** Состояние сервиса в сводке: нет данных, есть ошибки или всё в порядке */
type Health = "missing" | "failing" | "healthy";

const HEALTH_DOTS: Record<Health, string> = {
  missing: "bg-danger",
  failing: "bg-amber-400",
  healthy: "bg-emerald-400",
};

function healthOf(state: ServiceState): Health {
  if (state.snapshot === null) {
    return "missing";
  }
  return state.snapshot.errorsTotal > 0 ? "failing" : "healthy";
}

/** Значение из адреса, если оно из списка допустимых; иначе фильтра нет */
function pick<T extends string>(allowed: ReadonlyArray<T>, value: string | null): T | undefined {
  return allowed.find((item) => item === value);
}

/**
 * Логи сервисов: сводка нагрузки и памяти по всем сервисам и журнал выбранного с отбором
 * по запросам, событиям, ошибкам и тексту. Выбор лежит в адресе, ссылкой можно поделиться
 */
export function LogsTab() {
  const [params, setParams] = useSearchParams();
  const service = params.get("service") ?? DEFAULT_SERVICE;
  const kind = pick(LOG_KINDS, params.get("kind"));
  const level = pick(LOG_LEVELS, params.get("level"));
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
  const selected = states.data?.find((state) => state.service === service);
  // Без данных наблюдения у сервиса нет и журнала: его не запрашиваем, причину показывает сводка
  const hasJournal = !selected || selected.snapshot !== null;
  return (
    <div className="flex flex-col gap-4">
      {states.isError ? (
        <InlineNotice title="Сводка не загрузилась">{states.error.message}</InlineNotice>
      ) : null}
      {/* На телефоне плитки идут одной прокручиваемой вбок лентой, чтобы журнал был рядом */}
      <ul
        aria-label="Сервисы"
        className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 sm:mx-0 sm:grid sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] sm:overflow-visible sm:px-0 sm:pb-0"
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
        <SnapshotDetails state={selected} />
        <Slot name="centerServiceLog" props={{ service }} />
        {hasJournal ? (
          <>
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
          </>
        ) : null}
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
  return (
    <li className="w-40 shrink-0 snap-start sm:w-auto">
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
            className={cn("size-2 shrink-0 rounded-full", HEALTH_DOTS[healthOf(state)])}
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
              <span className="text-danger">ошибок {snapshot.errorsTotal}</span>
            ) : null}
          </span>
        ) : (
          <span className="truncate text-danger">{state.error}</span>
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
