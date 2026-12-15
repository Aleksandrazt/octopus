import { CalendarDays, ChevronLeft, ChevronRight, History, NotebookPen, Plus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { Button } from "@/components/ui/Button";

import {
  formatDay,
  formatMonth,
  shiftDay,
  toIsoDate,
  toIsoMonth,
  yearAgo,
  parseIsoDate,
} from "./dates";
import { DayPicker } from "./DatePickers";
import { DiaryLayout } from "./DiaryLayout";
import { DraftEntryCard, EntryCard } from "./EntryCard";
import { useDay } from "./hooks";
import { OnThisDay } from "./Memories";

const NAV_LINK =
  "inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-sm text-muted hover:bg-raised hover:text-ink";

/** Отдельный день: заметки с фото, переход на соседние дни и год назад */
export function DayPage() {
  const { date } = useParams();
  const parsed = parseIsoDate(date);
  return (
    <DiaryLayout>
      {parsed ? (
        <Day key={toIsoDate(parsed)} date={parsed} />
      ) : (
        <p className="p-8 text-center text-muted">Такой даты нет. Выбери день в календаре.</p>
      )}
    </DiaryLayout>
  );
}

function Day({ date }: { readonly date: Date }) {
  const iso = toIsoDate(date);
  const { data: entries, isPending, isError, error } = useDay(iso);
  // ?template= открывает черновик особой записи, например со страницы прогресса
  const [params, setParams] = useSearchParams();
  const templateId = params.get("template") ?? undefined;
  const [drafting, setDrafting] = useState(Boolean(templateId));
  const navigate = useNavigate();

  return (
    <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 md:px-8 lg:grid-cols-[minmax(0,1fr)_320px]">
      <section aria-label="Записи дня" className="flex min-w-0 flex-col gap-4">
        <nav className="flex flex-wrap items-center gap-1 text-sm">
          <Link to={`/diary?month=${toIsoMonth(date)}`} className={NAV_LINK}>
            <CalendarDays className="size-4" />
            <span className="capitalize">{formatMonth(date)}</span>
          </Link>
          <span className="ml-auto flex flex-wrap gap-1">
            <Link
              to={`/diary/day/${toIsoDate(shiftDay(date, -1))}`}
              aria-label="Предыдущий день"
              className={NAV_LINK}
            >
              <ChevronLeft className="size-4" />
            </Link>
            <Link to={`/diary/day/${toIsoDate(yearAgo(date))}`} className={NAV_LINK}>
              <History className="size-4" />
              Год назад
            </Link>
            <Link
              to={`/diary/day/${toIsoDate(shiftDay(date, 1))}`}
              aria-label="Следующий день"
              className={NAV_LINK}
            >
              <ChevronRight className="size-4" />
            </Link>
          </span>
        </nav>
        <header className="flex items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight first-letter:uppercase md:text-3xl">
            <DayPicker date={date} onPick={(day) => void navigate(`/diary/day/${toIsoDate(day)}`)}>
              {formatDay(date)}
            </DayPicker>
          </h1>
          {entries?.length && !drafting ? (
            <Button
              className="ml-auto shrink-0 whitespace-nowrap"
              onClick={() => setDrafting(true)}
            >
              <Plus className="size-4" />
              Ещё запись
            </Button>
          ) : null}
        </header>
        {isPending ? <p className="text-muted">Загрузка…</p> : null}
        {isError ? (
          <p role="alert" className="text-red-300">
            Не удалось загрузить день: {error.message}
          </p>
        ) : null}
        {entries?.length === 0 && !drafting ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-line px-6 py-12 text-center">
            <NotebookPen className="size-10 text-faint" />
            <p className="max-w-sm text-sm text-muted">
              В этот день записей нет. Добавь заметку, а к ней — фото.
            </p>
            <Button variant="primary" onClick={() => setDrafting(true)}>
              <Plus className="size-4" />
              Новая запись
            </Button>
          </div>
        ) : null}
        {entries?.map((entry) => (
          <EntryCard key={entry.id} entry={entry} />
        ))}
        {drafting ? (
          <DraftEntryCard
            date={iso}
            templateId={templateId}
            onClose={() => {
              setDrafting(false);
              // Иначе обновление страницы снова открыло бы черновик этого типа
              setParams({}, { replace: true });
            }}
          />
        ) : null}
      </section>
      <aside>
        <OnThisDay on={iso} title="В этот день раньше" />
      </aside>
    </div>
  );
}
