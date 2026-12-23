import { Activity, CalendarPlus, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, NavLink, useNavigate, useParams } from "react-router";

import {
  Button,
  buttonClassName,
  CollapseAllButton,
  Collapsible,
  Confirm,
  EmptyState,
  IconButton,
  InlineNotice,
  PageTitle,
} from "@/components/ui";
import { cn } from "@/lib/cn";
import { today } from "@/lib/dates";
import { useStoredSet } from "@/lib/useStoredSet";

import type { Template } from "./api";
import { DiaryLayout } from "./DiaryLayout";
import { ExerciseComparison } from "./ExerciseComparison";
import { useDeleteTemplate, useTemplateEntries, useTemplates } from "./hooks";
import { ProgressChart } from "./ProgressChart";
import { ProgressHistory } from "./ProgressHistory";
import { TemplateDialog } from "./TemplateDialog";
import { progressSeries } from "./templates";

/** Свёрнутые блоки прогресса: у каждого шаблона свои, выбор переживает перезагрузку */
const COLLAPSED_KEY = "octopus.diary.progress.collapsed";
const CHARTS_BLOCK = "charts";
const HISTORY_BLOCK = "history";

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
          <div className="flex items-center justify-between pl-2.5">
            <h2 className="text-xs font-medium text-faint">Шаблоны</h2>
            <IconButton label="Новый шаблон" onClick={() => setCreating(true)}>
              <Plus className="size-4" />
            </IconButton>
          </div>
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
  const lists = entries?.length ? template.fields.filter(({ kind }) => kind === "list") : [];
  const collapsed = useStoredSet(`${COLLAPSED_KEY}.${template.id}`);
  const blocks = [
    ...(series.length ? [CHARTS_BLOCK] : []),
    ...lists.map(({ id }) => id),
    HISTORY_BLOCK,
  ];

  return (
    <section aria-label={template.name} className="flex min-w-0 flex-col gap-5">
      <header className="flex flex-wrap items-center gap-2">
        <PageTitle className="mr-auto">{template.name}</PageTitle>
        {entries?.length ? (
          <CollapseAllButton
            allOpen={!collapsed.values.size}
            onCollapse={() => collapsed.replace(blocks)}
            onExpand={() => collapsed.replace([])}
          />
        ) : null}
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
        <Link
          to={`/diary/day/${today()}?template=${template.id}`}
          aria-label="Запись за сегодня"
          title="Запись за сегодня"
          className={buttonClassName({ variant: "primary" })}
        >
          <CalendarPlus className="size-4" />
          {/* На телефоне только значок: иначе кнопки шапки переносятся на вторую строку */}
          <span className="hidden sm:inline">Запись за сегодня</span>
        </Link>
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
        <Collapsible
          title="Графики"
          titleClassName="text-lg font-semibold"
          open={!collapsed.values.has(CHARTS_BLOCK)}
          onToggle={() => collapsed.toggle(CHARTS_BLOCK)}
        >
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {series.map((item) => (
              <ProgressChart key={item.key} series={item} />
            ))}
          </div>
        </Collapsible>
      ) : null}
      {lists.map((field) => (
        <ExerciseComparison
          key={field.id}
          field={field}
          entries={entries ?? []}
          followUp={followUp}
          collapsed={collapsed.values}
          onToggle={collapsed.toggle}
        />
      ))}
      {entries?.length ? (
        <ProgressHistory
          template={template}
          entries={entries}
          open={!collapsed.values.has(HISTORY_BLOCK)}
          onToggle={() => collapsed.toggle(HISTORY_BLOCK)}
        />
      ) : null}
      {editing ? <TemplateDialog template={template} onClose={() => setEditing(false)} /> : null}
    </section>
  );
}
