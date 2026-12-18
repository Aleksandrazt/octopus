import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CalendarDays,
  ChevronDown,
  MapPin,
  Pencil,
  RefreshCw,
  Repeat,
  Trash2,
} from "lucide-react";
import { format, isToday } from "date-fns";
import { ru } from "date-fns/locale/ru";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";

import { Button, IconButton } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { toIsoDate, parseIsoDate, shiftDay } from "@/features/diary/dates";
import { cn } from "@/lib/cn";
import { useStoredSet } from "@/lib/useStoredSet";

import type { CalendarEvent, CalendarState, DayPlan, PlanItem, PlanSource } from "./api";
import { useDeleteItem, useSyncCalendar, useUpdateItem } from "./hooks";
import { ItemFields } from "./ItemFields";
import { fromDraft, toDraft, validateItem, type ItemErrors, type ItemValues } from "./itemForm";
import { eventRange, groupItems, timedEntries } from "./timeline";
import { SOURCE_LABELS, timeRange } from "./schedule";

/** Куда ведёт отметка источника дела */
const SOURCE_LINKS: Partial<Record<PlanSource, (ref: string, day: string) => string>> = {
  tracker: () => "/tracker",
  publication: (ref) => `/publications/${ref}`,
  roadmap: () => "/center/plans",
  // Запись или шаг цели («запись:шаг») открывают окно записи в разделе заметок
  notes: (ref) => `/notes?note=${ref.split(":")[0]}`,
  // Рецепт открывается в разделе «Здоровье и уход»
  recipe: (ref) => `/care/recipes/${ref}`,
  // Напоминание дневника открывает черновик записи нужного типа в день дела
  diary: (ref, day) => `/diary/day/${day}?template=${ref}`,
};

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
        {calendar.error ? (
          <p role="alert" className="rounded-lg border border-red-400/30 bg-red-950/40 p-3 text-sm">
            Календарь Apple: {calendar.error}
          </p>
        ) : null}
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

interface ItemRowProps {
  readonly item: PlanItem;
  /** Соседи в списке без времени, с которыми дело меняется местами */
  readonly previous?: PlanItem;
  readonly next?: PlanItem;
}

function tomorrowOf(day: string): string {
  return toIsoDate(shiftDay(parseIsoDate(day) ?? new Date(), 1));
}

function ItemRow({ item, previous, next }: ItemRowProps) {
  const [editing, setEditing] = useState(false);
  const update = useUpdateItem();
  const remove = useDeleteItem();
  const range = timeRange(item.startTime, item.endTime);
  const link = item.sourceRef ? SOURCE_LINKS[item.source]?.(item.sourceRef, item.day) : undefined;
  const swap = (other: PlanItem) => {
    update.mutate({ id: item.id, changes: { position: other.position } });
    update.mutate({ id: other.id, changes: { position: item.position } });
  };

  return (
    <li
      className={cn(
        "group flex items-start gap-3 rounded-lg border border-line bg-panel px-3 py-2",
        item.done && "opacity-60",
      )}
    >
      <input
        type="checkbox"
        checked={item.done}
        aria-label={`Сделано: ${item.title}`}
        onChange={(event) =>
          update.mutate({ id: item.id, changes: { done: event.target.checked } })
        }
        className="mt-1 size-4 shrink-0 accent-accent"
      />
      <div className="min-w-0 flex-1">
        <p className={cn("text-sm", item.done && "line-through")}>
          {range ? <span className="mr-2 font-mono text-xs text-muted">{range}</span> : null}
          {item.title}
        </p>
        <p className="flex flex-wrap items-center gap-x-3 text-xs text-faint">
          {item.source === "routine" || item.routineId ? (
            <span className="inline-flex items-center gap-1">
              <Repeat className="size-3" />
              Регулярное
            </span>
          ) : null}
          {link ? (
            <Link to={link} className="hover:text-accent">
              {SOURCE_LABELS[item.source]}
            </Link>
          ) : null}
          {item.notes ? <span className="whitespace-pre-line">{item.notes}</span> : null}
        </p>
      </div>
      <div className="flex shrink-0 items-center opacity-70 group-hover:opacity-100">
        {previous ? (
          <IconButton label="Выше" onClick={() => swap(previous)}>
            <ArrowUp className="size-4" />
          </IconButton>
        ) : null}
        {next ? (
          <IconButton label="Ниже" onClick={() => swap(next)}>
            <ArrowDown className="size-4" />
          </IconButton>
        ) : null}
        {!item.done ? (
          <IconButton
            label="Перенести на завтра"
            onClick={() => update.mutate({ id: item.id, changes: { day: tomorrowOf(item.day) } })}
          >
            <ArrowRight className="size-4" />
          </IconButton>
        ) : null}
        <IconButton label="Изменить" onClick={() => setEditing(true)}>
          <Pencil className="size-4" />
        </IconButton>
        <IconButton label="Удалить" onClick={() => remove.mutate(item.id)}>
          <Trash2 className="size-4" />
        </IconButton>
      </div>
      {editing ? <EditItemDialog item={item} onClose={() => setEditing(false)} /> : null}
    </li>
  );
}

function EditItemDialog({
  item,
  onClose,
}: {
  readonly item: PlanItem;
  readonly onClose: () => void;
}) {
  const [values, setValues] = useState<ItemValues>(() => fromDraft(item));
  const [errors, setErrors] = useState<ItemErrors>({});
  const update = useUpdateItem();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = validateItem(values);
    setErrors(found);
    if (Object.keys(found).length === 0) {
      update.mutate({ id: item.id, changes: toDraft(values) }, { onSuccess: onClose });
    }
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())} title="Изменить дело">
      <form onSubmit={submit} noValidate className="flex w-[min(480px,86vw)] flex-col gap-4">
        <ItemFields
          values={values}
          errors={errors}
          onChange={(changes) => setValues((current) => ({ ...current, ...changes }))}
        />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Отмена</Button>
          <Button type="submit" variant="primary" disabled={update.isPending}>
            Сохранить
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
