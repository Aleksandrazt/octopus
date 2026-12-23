import { CalendarDays, ChevronLeft, ChevronRight, History, NotebookPen, Plus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import {
  formatDay,
  formatMonth,
  shiftDay,
  today,
  toIsoDate,
  toIsoMonth,
  yearAgo,
  parseIsoDate,
} from "@/lib/dates";
import { ENTRY_PARAM, PHOTO_PARAM } from "@/lib/diaryEntryLink";
import { Button, EmptyState, IconButton, InlineNotice, PageTitle } from "@/components/ui";

import type { Entry } from "./api";
import { DayCoverPicker } from "./DayCoverPicker";
import { DayEntriesNav } from "./DayEntriesNav";
import { DayPicker } from "./DatePickers";
import { DiaryLayout } from "./DiaryLayout";
import { DraftEntryCard, EntryCard } from "./EntryCard";
import { useDay, useTemplates } from "./hooks";
import { splitServiceEntries } from "./templates";
import { OnThisDay } from "./Memories";

const FUTURE_DAY =
  "Этот день ещё не наступил. Запись можно сделать только за сегодняшний или прошедший день.";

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
  const { data: dayEntries, isPending, isError, error } = useDay(iso);
  const { data: templates = [] } = useTemplates();
  // Записи об ачивках и другие служебные не оттесняют свои записи дня, а черновик стоит
  // перед ними: там же окажется и созданная из него запись
  const { own, service } = splitServiceEntries(dayEntries ?? [], templates);
  const entries = dayEntries && [...own, ...service];
  // ?template= открывает черновик особой записи, например со страницы прогресса
  const [params, setParams] = useSearchParams();
  const templateId = params.get("template") ?? undefined;
  // Записывать можно только то, что уже было: будущий день открывается только для чтения
  const future = iso > today();
  const [drafting, setDrafting] = useState(Boolean(templateId) && !future);
  // Запись, созданная из черновика вместе с файлами, появляется сразу в редакторе
  const [createdId, setCreatedId] = useState<string>();
  const navigate = useNavigate();
  const renderEntry = (entry: Entry) => (
    <EntryCard
      // Новый ключ пересоздаёт карточку, когда запись отмечена созданной: флаг
      // startEditing читается при монтировании, а список дня мог обновиться раньше
      key={entry.id === createdId ? `${entry.id}:created` : entry.id}
      entry={entry}
      startEditing={entry.id === createdId}
      focused={entry.id === params.get(ENTRY_PARAM)}
      startPhotoId={params.get(PHOTO_PARAM) ?? undefined}
    />
  );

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
              title="Предыдущий день"
              className={NAV_LINK}
            >
              <ChevronLeft className="size-4" />
            </Link>
            <Link
              to={`/diary/day/${toIsoDate(yearAgo(date))}`}
              aria-label="Год назад"
              title="Год назад"
              className={NAV_LINK}
            >
              <History className="size-4" />
            </Link>
            <Link
              to={`/diary/day/${toIsoDate(shiftDay(date, 1))}`}
              aria-label="Следующий день"
              title="Следующий день"
              className={NAV_LINK}
            >
              <ChevronRight className="size-4" />
            </Link>
          </span>
        </nav>
        <header className="flex flex-wrap items-center gap-3">
          <PageTitle className="md:text-3xl">
            <DayPicker date={date} onPick={(day) => void navigate(`/diary/day/${toIsoDate(day)}`)}>
              {formatDay(date)}
            </DayPicker>
          </PageTitle>
          <span className="ml-auto flex shrink-0 gap-2">
            {entries ? <DayCoverPicker entries={entries} templates={templates} /> : null}
            {entries?.length && !drafting && !future ? (
              <IconButton variant="secondary" label="Ещё запись" onClick={() => setDrafting(true)}>
                <Plus className="size-4" />
              </IconButton>
            ) : null}
          </span>
        </header>
        {isPending ? <p className="text-muted">Загрузка…</p> : null}
        {isError ? <InlineNotice>Не удалось загрузить день: {error.message}</InlineNotice> : null}
        {entries?.length === 0 && future ? (
          <EmptyState icon={NotebookPen}>{FUTURE_DAY}</EmptyState>
        ) : null}
        {entries?.length === 0 && !drafting && !future ? (
          <EmptyState
            icon={NotebookPen}
            action={
              <Button variant="primary" onClick={() => setDrafting(true)}>
                <Plus className="size-4" />
                Новая запись
              </Button>
            }
          >
            В этот день записей нет. Добавь заметку, а к ней — фото.
          </EmptyState>
        ) : null}
        {entries ? <DayEntriesNav entries={entries} templates={templates} /> : null}
        {own.map(renderEntry)}
        {drafting ? (
          <DraftEntryCard
            date={iso}
            templateId={templateId}
            onClose={(created) => {
              setDrafting(false);
              setCreatedId(created);
              // Иначе обновление страницы снова открыло бы черновик этого типа
              setParams({}, { replace: true });
            }}
          />
        ) : null}
        {service.map(renderEntry)}
      </section>
      <aside>
        <OnThisDay on={iso} title="В этот день раньше" />
      </aside>
    </div>
  );
}
