import { CalendarDays, ChevronDown, MapPin, RefreshCw } from "lucide-react";
import { format, isToday } from "date-fns";
import { ru } from "date-fns/locale/ru";
import type { ReactNode } from "react";
import { Link } from "react-router";

import { Button } from "@/components/ui/Button";
import { InlineNotice } from "@/components/ui/Notice";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { cn } from "@/lib/cn";
import { useStoredSet } from "@/lib/useStoredSet";

import type { CalendarEvent, CalendarState, DayPlan } from "./api";
import { useSyncCalendar } from "./hooks";
import { ItemRow } from "./PlanItemRow";
import { eventRange, groupItems, timedEntries } from "./timeline";

/** План дня: прогресс, события на весь день, лента по времени, дела по группам и сделанное */
export function DayTimeline({ plan }: { readonly plan: DayPlan }) {
  const allDay = plan.calendar.events.filter((event) => event.allDay);
  const timed = timedEntries(plan).filter((entry) => entry.kind === "event" || !entry.item.done);
  const groups = groupItems(plan.items.filter((item) => item.startTime === null && !item.done));
  const done = plan.items.filter((item) => item.done);
  const empty = plan.items.length === 0 && plan.calendar.events.length === 0;
  const collapsed = useStoredSet(COLLAPSED_KEY);
  const isOpen = (key: string) => !collapsed.values.has(key);

  return (
    <div className="flex flex-col gap-5">
      <CalendarNotice calendar={plan.calendar} day={plan.day} />
      {plan.items.length > 0 ? <ProgressBar done={done.length} total={plan.items.length} /> : null}
      {allDay.length > 0 ? (
        <ul aria-label="На весь день" className="flex flex-wrap gap-2">
          {allDay.map((event) => (
            <li
              key={`${event.uid}-all-day`}
              className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-500/10 px-3 py-1 text-xs"
            >
              <CalendarDays className="size-3.5 text-sky-300" />
              {event.title}
            </li>
          ))}
        </ul>
      ) : null}
      {empty ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-faint">
          На этот день пока ничего нет. Добавь дело вручную или выбери из подсказок.
        </p>
      ) : null}
      {timed.length > 0 ? (
        <Section title="По времени">
          {timed.map((entry) =>
            entry.kind === "event" ? (
              <EventRow
                key={`event-${entry.event.uid}-${entry.at}`}
                event={entry.event}
                day={plan.day}
              />
            ) : (
              <ItemRow key={entry.item.id} item={entry.item} />
            ),
          )}
        </Section>
      ) : null}
      {groups.length > 0 ? (
        <section aria-label="Без времени" className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <h2 className="flex-1 text-xs font-semibold tracking-wide text-muted uppercase">
              Без времени
            </h2>
            {groups.length > 1 ? (
              <button
                type="button"
                onClick={() =>
                  collapsed.replace(
                    groups.every((group) => isOpen(group.key))
                      ? [...collapsed.values, ...groups.map((group) => group.key)]
                      : [...collapsed.values].filter(
                          (key) => !groups.some((group) => group.key === key),
                        ),
                  )
                }
                className="text-xs text-muted hover:text-ink"
              >
                {groups.every((group) => isOpen(group.key)) ? "Свернуть всё" : "Развернуть всё"}
              </button>
            ) : null}
          </div>
          {groups.map((group) => (
            <Group
              key={group.key}
              title={group.title}
              count={group.items.length}
              open={isOpen(group.key)}
              onToggle={() => collapsed.toggle(group.key)}
            >
              {group.items.map((item, index) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  previous={group.items[index - 1]}
                  next={group.items[index + 1]}
                />
              ))}
            </Group>
          ))}
        </section>
      ) : null}
      {done.length > 0 ? (
        <Group
          title="Сделано"
          count={done.length}
          open={collapsed.values.has(DONE_KEY)}
          onToggle={() => collapsed.toggle(DONE_KEY)}
        >
          {done.map((item) => (
            <ItemRow key={item.id} item={item} />
          ))}
        </Group>
      ) : null}
    </div>
  );
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">{title}</h2>
      <ul className="flex flex-col gap-1.5">{children}</ul>
    </section>
  );
}

/** Ключ localStorage со свёрнутыми группами дня */
const COLLAPSED_KEY = "planner.collapsedGroups";
/**
 * Сделанное по умолчанию свёрнуто: в наборе хранится не «свёрнуто», а «раскрыто»,
 * поэтому ключ означает, что блок открыли
 */
const DONE_KEY = "done-open";

interface GroupProps {
  readonly title: string;
  readonly count: number;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly children: ReactNode;
}

/** Сворачиваемая группа дел: заголовок с числом, по нажатию прячет и показывает дела */
function Group({ title, count, open, onToggle, children }: GroupProps) {
  return (
    <section aria-label={title} className="flex flex-col gap-1.5">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex w-full items-center gap-1.5 rounded-md py-1 text-left text-sm font-medium text-muted hover:text-ink"
        >
          <ChevronDown
            aria-hidden
            className={cn("size-4 shrink-0 transition-transform", !open && "-rotate-90")}
          />
          <span className="flex-1">{title}</span>
          <span className="text-xs text-faint tabular-nums">{count}</span>
        </button>
      </h3>
      {open ? <ul className="flex flex-col gap-1.5">{children}</ul> : null}
    </section>
  );
}

/** «сегодня в 14:32» или «15 дек. в 09:10» */
function syncedLabel(moment: Date): string {
  const time = format(moment, "HH:mm");
  return isToday(moment)
    ? `сегодня в ${time}`
    : `${format(moment, "d MMM", { locale: ru })} в ${time}`;
}

/**
 * Состояние календаря Apple: когда события дня получены и кнопка синка, причина сбоя
 * или подсказка, как подключить календарь
 */
function CalendarNotice({
  calendar,
  day,
}: {
  readonly calendar: CalendarState;
  readonly day: string;
}) {
  if (calendar.connected) {
    return (
      <div className="flex flex-col gap-2">
        {calendar.error ? <InlineNotice>Календарь Apple: {calendar.error}</InlineNotice> : null}
        <CalendarSync day={day} syncedAt={calendar.syncedAt} />
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-line bg-panel p-3 text-sm text-muted">
      <p className="font-medium text-ink">Календарь Apple не подключён</p>
      <p className="mt-1">
        Создай на appleid.apple.com пароль приложения и добавь в{" "}
        <Link to="/credentials" className="text-accent hover:underline">
          учётные данные
        </Link>{" "}
        запись «Логин и пароль»: логин — твой Apple ID, пароль — пароль приложения, машинный ключ{" "}
        <code>appleid</code>, доступ для сервиса planner.
      </p>
    </div>
  );
}

/** Время последнего обращения к календарю и кнопка, чтобы перечитать день из iCloud */
function CalendarSync({ day, syncedAt }: { readonly day: string; readonly syncedAt: Date | null }) {
  const sync = useSyncCalendar(day);
  return (
    <div className="flex items-center gap-2 text-xs text-faint">
      <CalendarDays aria-hidden className="size-3.5 text-sky-300" />
      <span>
        Календарь Apple
        {syncedAt ? ` · обновлён ${syncedLabel(syncedAt)}` : " · ещё не получен"}
      </span>
      <Button
        className="ml-auto h-7 px-2 text-xs"
        disabled={sync.isPending}
        onClick={() => sync.mutate()}
        title="Заново получить события этого дня из iCloud"
      >
        <RefreshCw className={cn("size-3.5", sync.isPending && "animate-spin")} />
        {sync.isPending ? "Синхронизирую…" : "Синхронизировать"}
      </Button>
    </div>
  );
}

function EventRow({ event, day }: { readonly event: CalendarEvent; readonly day: string }) {
  const range = eventRange(event, day);
  return (
    <li className="flex items-start gap-3 rounded-lg border border-sky-400/30 bg-sky-500/5 px-3 py-2">
      <CalendarDays aria-hidden className="mt-0.5 size-4 shrink-0 text-sky-300" />
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          <span className="mr-2 font-mono text-xs text-sky-200">{range}</span>
          {event.title}
        </p>
        <p className="flex flex-wrap gap-x-3 text-xs text-faint">
          {event.calendar ? <span>{event.calendar}</span> : null}
          {event.location ? (
            <span className="inline-flex items-center gap-1">
              <MapPin className="size-3" />
              {event.location}
            </span>
          ) : null}
        </p>
      </div>
    </li>
  );
}
