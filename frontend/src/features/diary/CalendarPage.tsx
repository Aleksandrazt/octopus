import { isSameMonth } from "date-fns";
import { Camera, ChevronLeft, ChevronRight, Film, NotebookPen } from "lucide-react";
import { Link, useSearchParams } from "react-router";

import { Slot } from "@/app/Slot";
import { Button, IconButton } from "@/components/ui/Button";
import { InlineNotice } from "@/components/ui/Notice";
import { PageTitle } from "@/components/ui/PageTitle";
import { cn } from "@/lib/cn";
import {
  formatMonth,
  monthGrid,
  parseMonth,
  shiftMonth,
  toIsoDate,
  toIsoMonth,
  today,
  weekdayLabels,
} from "@/lib/dates";

import type { CalendarDay } from "./api";
import { MonthPicker } from "./DatePickers";
import { DiaryLayout } from "./DiaryLayout";
import { useCalendar } from "./hooks";
import { OnThisDay, RandomMemories, RandomQuote } from "./Memories";

/** Календарь месяца и воспоминания: «в этот день» и случайная подборка */
export function CalendarPage() {
  const [params, setParams] = useSearchParams();
  const month = parseMonth(params.get("month"));
  const goTo = (target: Date) => setParams({ month: toIsoMonth(target) });

  return (
    <DiaryLayout>
      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 md:px-8 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section aria-label="Календарь">
          <div className="mb-4 flex items-center gap-2">
            <PageTitle className="text-xl whitespace-nowrap capitalize sm:text-2xl">
              <MonthPicker month={month} onPick={goTo}>
                {formatMonth(month)}
              </MonthPicker>
            </PageTitle>
            <span className="ml-auto flex shrink-0 items-center gap-1">
              <IconButton label="Предыдущий месяц" onClick={() => goTo(shiftMonth(month, -1))}>
                <ChevronLeft className="size-4" />
              </IconButton>
              <Button className="whitespace-nowrap" onClick={() => goTo(new Date())}>
                Этот месяц
              </Button>
              <IconButton label="Следующий месяц" onClick={() => goTo(shiftMonth(month, 1))}>
                <ChevronRight className="size-4" />
              </IconButton>
            </span>
          </div>
          <MonthGrid month={month} />
        </section>
        <aside className="flex flex-col gap-6">
          <RandomQuote />
          <Slot name="diaryCalendarAside" props={{}} />
          <OnThisDay on={today()} title="В этот день" />
          <RandomMemories />
        </aside>
      </div>
    </DiaryLayout>
  );
}

function MonthGrid({ month }: { readonly month: Date }) {
  const { data, isError, error } = useCalendar(month.getFullYear(), month.getMonth() + 1);
  const days = new Map((data ?? []).map((day) => [day.date, day]));
  const current = today();

  return (
    <div>
      {isError ? (
        <InlineNotice className="mb-3">
          Не удалось загрузить календарь: {error.message}
        </InlineNotice>
      ) : null}
      <div className="grid grid-cols-7 gap-1 pb-1 text-center text-xs text-faint uppercase">
        {weekdayLabels().map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
      <ol className="grid grid-cols-7 gap-1">
        {monthGrid(month).map((date) => {
          const iso = toIsoDate(date);
          return (
            <li key={iso}>
              <DayCell
                date={date}
                iso={iso}
                day={days.get(iso)}
                outside={!isSameMonth(date, month)}
                isToday={iso === current}
              />
            </li>
          );
        })}
      </ol>
    </div>
  );
}

interface DayCellProps {
  readonly date: Date;
  readonly iso: string;
  readonly day: CalendarDay | undefined;
  readonly outside: boolean;
  readonly isToday: boolean;
}

/** Ячейка дня: обложка из первого фото, число записей и фото; пустой день тоже открывается */
function DayCell({ date, iso, day, outside, isToday }: DayCellProps) {
  const videos = day?.videos ? `, видео ${day.videos}` : "";
  const label = day
    ? `${iso}: записей ${day.entries}, фото ${day.photos}${videos}`
    : `${iso}: нет записей`;
  return (
    <Link
      to={`/diary/day/${iso}`}
      aria-label={label}
      className={cn(
        "group relative flex aspect-square flex-col overflow-hidden rounded-lg border border-line bg-panel p-1.5 text-sm",
        "transition duration-200 ease-spring hover:z-10 hover:scale-[1.04] hover:border-section-diary/60 hover:shadow-lg hover:shadow-black/40 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
        outside && "opacity-40",
        day && !day.coverSrc && "border-section-diary-deep/30 bg-section-diary-deep/10",
      )}
    >
      {day?.coverSrc ? (
        <img
          src={day.coverSrc}
          alt=""
          loading="lazy"
          className="absolute inset-0 size-full object-cover opacity-85 transition-opacity group-hover:opacity-100"
        />
      ) : null}
      <span
        className={cn(
          "relative inline-flex size-6 items-center justify-center rounded-full text-xs font-medium",
          isToday ? "bg-accent text-on-accent" : day?.coverSrc && "bg-black/50 text-white",
        )}
      >
        {date.getDate()}
      </span>
      {day ? (
        <span
          aria-hidden
          className="relative mt-auto inline-flex items-center gap-0.5 self-end rounded bg-black/55 px-1 text-[10px] whitespace-nowrap text-white"
        >
          <DayBadge day={day} />
        </span>
      ) : null}
    </Link>
  );
}

/** Значки дня: число фото и видео, а без них — число записей */
function DayBadge({ day }: { readonly day: CalendarDay }) {
  if (!day.photos && !day.videos) {
    return (
      <>
        <NotebookPen className="size-2.5" />
        {day.entries}
      </>
    );
  }
  return (
    <>
      {day.photos ? (
        <>
          <Camera className="size-2.5" />
          {day.photos}
        </>
      ) : null}
      {day.videos ? (
        <>
          <Film className={cn("size-2.5", day.photos && "ml-1")} />
          {day.videos}
        </>
      ) : null}
    </>
  );
}
