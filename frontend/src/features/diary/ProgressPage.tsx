import { Activity, CalendarPlus, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, NavLink, useNavigate, useParams } from "react-router";

import {
  Button,
  buttonClassName,
  Confirm,
  EmptyState,
  IconButton,
  InlineNotice,
  PageTitle,
} from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatShortDay, today } from "@/lib/dates";

import type { Entry, Template } from "./api";
import { DiaryLayout } from "./DiaryLayout";
import { ExerciseComparison } from "./ExerciseComparison";
import { useDeleteTemplate, useTemplateEntries, useTemplates } from "./hooks";
import { MediaPreview } from "./MediaPreview";
import { ProgressChart } from "./ProgressChart";
import { TemplateDialog } from "./TemplateDialog";
import { formatValue, progressSeries } from "./templates";

/** Сколько миниатюр записи показывать в строке истории */
const THUMBNAILS = 4;

const QUOTE_DISPLAY = "quote";

/** Вкладка «Прогресс»: шаблоны особых записей и развитие по записям выбранного шаблона */
export function ProgressPage() {
  const { templateId } = useParams();
  const { data: allTemplates, isPending, isError, error } = useTemplates();
  // Цитаты не про развитие: их тип живёт в дневнике и воспоминаниях, но не в прогрессе.
  // Служебные типы вроде «Ачивки» заполняют другие сервисы, им тут тоже не место
  const templates = allTemplates?.filter(
    (template) => template.display !== QUOTE_DISPLAY && template.countsAsActivity,
  );
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const selected = allTemplates?.find(({ id }) => id === templateId) ?? templates?.[0];

  return (
    <DiaryLayout>
      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 md:px-8 lg:grid-cols-[240px_minmax(0,1fr)]">
        <aside className="flex flex-col gap-2">
          <Button variant="primary" className="w-fit" onClick={() => setCreating(true)}>
            <Plus className="size-4" />
            Новый шаблон
          </Button>
          {isPending ? <p className="text-sm text-muted">Загрузка…</p> : null}
          {isError ? (
            <InlineNotice>Не удалось загрузить шаблоны: {error.message}</InlineNotice>
          ) : null}
          {templates?.length ? (
            <nav aria-label="Шаблоны" className="flex flex-col gap-0.5">
              {templates.map((template) => (
                <NavLink
                  key={template.id}
                  to={`/diary/progress/${template.id}`}
                  className={cn(
                    "rounded-md px-2.5 py-1.5 text-sm text-muted hover:bg-raised hover:text-ink",
                    template.id === selected?.id && "bg-raised text-ink",
                  )}
                >
                  {template.name}
                </NavLink>
              ))}
            </nav>
          ) : null}
        </aside>
        {selected ? (
          <TemplateProgress
            key={selected.id}
            template={selected}
            followUp={allTemplates?.find(({ id }) => id === selected.followUpTemplateId)}
          />
        ) : null}
        {!selected && templates?.length === 0 ? (
          <EmptyState
            icon={Activity}
            action={
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus className="size-4" />
                Создать шаблон
              </Button>
            }
          >
            Шаблон — это особый тип записи со своими полями: вес, замеры, рабочие веса и повторы.
            Записи по шаблону ведутся в дневнике, а здесь видно, как меняются значения.
          </EmptyState>
        ) : null}
      </div>
      {creating ? (
        <TemplateDialog
          onClose={() => setCreating(false)}
          onSaved={(id) => void navigate(`/diary/progress/${id}`)}
        />
      ) : null}
    </DiaryLayout>
  );
}

function TemplateProgress({
  template,
  followUp,
}: {
  readonly template: Template;
  /** Тип записи следующего дня, например крепатура после тренировки */
  readonly followUp: Template | undefined;
}) {
  const { data: entries, isPending, isError, error } = useTemplateEntries(template.id);
  const [editing, setEditing] = useState(false);
  const remove = useDeleteTemplate();
  const navigate = useNavigate();
  const series = entries ? progressSeries(template, entries) : [];

  return (
    <section aria-label={template.name} className="flex min-w-0 flex-col gap-5">
      <header className="flex flex-wrap items-center gap-2">
        <PageTitle className="mr-auto">{template.name}</PageTitle>
        <Link
          to={`/diary/day/${today()}?template=${template.id}`}
          className={buttonClassName({ variant: "primary" })}
        >
          <CalendarPlus className="size-4" />
          Запись за сегодня
        </Link>
        <IconButton label="Изменить шаблон" onClick={() => setEditing(true)}>
          <Pencil className="size-4" />
        </IconButton>
        <Confirm
          trigger={
            <IconButton label="Удалить шаблон">
              <Trash2 className="size-4" />
            </IconButton>
          }
          title="Удалить шаблон?"
          subject={template.name}
          description="Удалить можно только шаблон без записей. Сами записи дневника не трогаются."
          confirmLabel="Удалить"
          onConfirm={() =>
            remove.mutate(template.id, { onSuccess: () => void navigate("/diary/progress") })
          }
        />
      </header>
      {isPending ? <p className="text-muted">Загрузка…</p> : null}
      {isError ? <InlineNotice>Не удалось загрузить записи: {error.message}</InlineNotice> : null}
      {entries?.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line px-6 py-10 text-center text-sm text-muted">
          По этому шаблону записей пока нет. Нажми «Запись за сегодня» или выбери тип записи «
          {template.name}» в любом дне дневника.
        </p>
      ) : null}
      {series.length ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {series.map((item) => (
            <ProgressChart key={item.key} series={item} />
          ))}
        </div>
      ) : null}
      {entries?.length
        ? template.fields
            .filter(({ kind }) => kind === "list")
            .map((field) => (
              <ExerciseComparison
                key={field.id}
                field={field}
                entries={entries}
                followUp={followUp}
              />
            ))
        : null}
      {entries?.length ? <ProgressTable template={template} entries={entries} /> : null}
      {editing ? <TemplateDialog template={template} onClose={() => setEditing(false)} /> : null}
    </section>
  );
}

/** Все записи шаблона по датам: значения полей и миниатюры фото для сравнения «было — стало» */
function ProgressTable({
  template,
  entries,
}: {
  readonly template: Template;
  readonly entries: ReadonlyArray<Entry>;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-line">
      <table className="w-full text-sm">
        <caption className="sr-only">История записей «{template.name}»</caption>
        <thead className="bg-raised/60 text-left text-xs text-muted">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Дата
            </th>
            {template.fields.map((field) => (
              <th key={field.id} scope="col" className="px-3 py-2 font-medium whitespace-nowrap">
                {field.label}
              </th>
            ))}
            <th scope="col" className="px-3 py-2 font-medium">
              Фото
            </th>
          </tr>
        </thead>
        <tbody>
          {[...entries].reverse().map((entry) => (
            <tr key={entry.id} className="border-t border-line align-top">
              <td className="px-3 py-2 whitespace-nowrap">
                <Link
                  to={`/diary/day/${entry.date}`}
                  className="text-section-diary hover:underline"
                >
                  {formatShortDay(entry.date)}
                </Link>
              </td>
              {template.fields.map((field) => {
                const value = entry.values[field.id];
                return (
                  <td key={field.id} className="px-3 py-2">
                    {value === undefined ? (
                      <span className="text-faint">—</span>
                    ) : (
                      formatValue(field, value)
                    )}
                  </td>
                );
              })}
              <td className="px-3 py-2">
                <span className="flex gap-1">
                  {entry.photos.slice(0, THUMBNAILS).map((photo) => (
                    <Link
                      key={photo.id}
                      to={`/diary/day/${entry.date}`}
                      className="block size-12 overflow-hidden rounded-md"
                    >
                      <MediaPreview
                        media={photo}
                        alt={photo.caption ?? `Фото ${formatShortDay(entry.date)}`}
                        className="size-full"
                      />
                    </Link>
                  ))}
                  {entry.photos.length > THUMBNAILS ? (
                    <span className="self-center text-xs text-muted">
                      +{entry.photos.length - THUMBNAILS}
                    </span>
                  ) : null}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
