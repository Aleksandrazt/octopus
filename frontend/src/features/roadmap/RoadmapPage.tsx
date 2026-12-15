import { Check, Circle } from "lucide-react";
import type { ReactNode } from "react";
import { useSearchParams } from "react-router";

import { SECTIONS } from "@/app/sections";
import { SectionIcon } from "@/components/ui/SectionIcon";
import { cn } from "@/lib/cn";

import type { Counts, PlanSection, Roadmap } from "./api";
import { useRoadmap } from "./hooks";
import {
  isShowFilter,
  PROGRESS_VIEWS,
  SHOW_FILTERS,
  visibleSections,
  type ShowFilter,
} from "./progress";

const modifiedFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
});

/** Планы проекта: общий прогресс, этапы и разделы документа с пунктами */
export function RoadmapPage() {
  const { data: roadmap, isPending, isError, error } = useRoadmap();
  const [params, setParams] = useSearchParams();
  const showParam = params.get("show");
  const show: ShowFilter = isShowFilter(showParam) ? showParam : "all";

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
        <SectionIcon section={SECTIONS.roadmap} />
        <span className="text-sm font-medium">{SECTIONS.roadmap.title}</span>
        {roadmap ? (
          <span className="ml-auto truncate text-xs text-faint">
            Файл изменён {modifiedFormat.format(roadmap.modifiedAt)}
          </span>
        ) : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-6 md:px-8">
          {isPending ? <p className="text-muted">Загрузка…</p> : null}
          {isError ? (
            <p role="alert" className="text-red-300">
              Не удалось загрузить планы: {error.message}
            </p>
          ) : null}
          {roadmap ? (
            <RoadmapView
              roadmap={roadmap}
              show={show}
              onShow={(next) => setParams(next === "all" ? {} : { show: next }, { replace: true })}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function RoadmapView({
  roadmap,
  show,
  onShow,
}: {
  readonly roadmap: Roadmap;
  readonly show: ShowFilter;
  readonly onShow: (show: ShowFilter) => void;
}) {
  const parts = roadmap.parts
    .map((part) => ({ ...part, visible: visibleSections(part.sections, show) }))
    .filter((part) => part.visible.length);

  return (
    <>
      <section aria-label="Общий прогресс" className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold tracking-tight">{roadmap.title}</h1>
        {roadmap.updated ? (
          <p className="text-sm text-muted">Обновлено: {roadmap.updated}</p>
        ) : null}
        <ProgressBar counts={roadmap.counts} className="mt-2 h-2.5" />
        <p className="text-sm text-muted">
          Сделано <b className="text-ink">{roadmap.counts.done}</b> из {roadmap.counts.total}{" "}
          пунктов · {roadmap.counts.percent}%
        </p>
      </section>
      {roadmap.stages.length ? <Stages stages={roadmap.stages} /> : null}
      <nav aria-label="Показать" className="flex flex-wrap gap-1">
        {(Object.keys(SHOW_FILTERS) as ShowFilter[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={show === key}
            onClick={() => onShow(key)}
            className={cn(
              "inline-flex h-7 items-center rounded-full border border-line px-3 text-sm text-muted hover:text-ink",
              show === key && "border-lime-400/70 bg-lime-500/15 text-ink",
            )}
          >
            {SHOW_FILTERS[key].label}
          </button>
        ))}
      </nav>
      {parts.length === 0 ? (
        <p className="py-8 text-center text-muted">Таких разделов нет</p>
      ) : null}
      {parts.map((part) => (
        <section key={part.title} aria-label={part.title} className="flex flex-col gap-3">
          <h2 className="flex items-baseline gap-2 text-lg font-semibold">
            {part.title}
            <span className="text-sm font-normal text-faint">
              {part.counts.done} из {part.counts.total}
            </span>
          </h2>
          {part.visible.map((section) => (
            <SectionCard key={section.title} section={section} />
          ))}
        </section>
      ))}
    </>
  );
}

function Stages({ stages }: { readonly stages: Roadmap["stages"] }) {
  return (
    <section aria-label="Карта этапов" className="rounded-xl border border-line bg-panel p-4">
      <h2 className="mb-3 text-sm font-semibold">Карта этапов</h2>
      <ol className="flex flex-col gap-2">
        {stages.map((stage) => (
          <li key={stage.title} className="grid gap-x-3 text-sm sm:grid-cols-[14rem_9rem_1fr]">
            <span className="font-medium">{stage.title}</span>
            <span className="text-muted">{stage.status}</span>
            <span className="text-faint">{stage.result}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Раздел с пунктами; полностью сделанные свёрнуты, чтобы на виду было оставшееся */
function SectionCard({ section }: { readonly section: PlanSection }) {
  const view = PROGRESS_VIEWS[section.progress];
  return (
    <details
      open={section.progress !== "done"}
      className="group rounded-xl border border-line bg-panel"
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 p-4">
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{section.title}</span>
          <ProgressBar counts={section.counts} tone={view.bar} className="mt-2 h-1.5" />
        </span>
        <span className="shrink-0 text-xs text-faint tabular-nums">
          {section.counts.done}/{section.counts.total}
        </span>
        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs", view.badge)}>
          {view.label}
        </span>
      </summary>
      <ul aria-label={section.title} className="flex flex-col gap-1.5 px-4 pb-4">
        {section.items.map((item, index) => (
          <li
            key={index}
            aria-label={`${item.done ? "Сделано" : "Не сделано"}: ${item.text}`}
            className="flex gap-2 text-sm"
          >
            {item.done ? (
              <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-emerald-400" />
            ) : (
              <Circle aria-hidden className="mt-0.5 size-4 shrink-0 text-faint" />
            )}
            <span className={cn(item.done && "text-muted")}>
              <InlineCode text={item.text} />
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Код в обратных кавычках из документа показывается моноширинным шрифтом */
function InlineCode({ text }: { readonly text: string }): ReactNode {
  return text.split("`").map((piece, index) =>
    index % 2 ? (
      <code key={index} className="rounded bg-raised px-1 font-mono text-[0.85em]">
        {piece}
      </code>
    ) : (
      piece
    ),
  );
}

function ProgressBar({
  counts,
  tone = "bg-lime-400",
  className,
}: {
  readonly counts: Counts;
  readonly tone?: string;
  readonly className?: string;
}) {
  return (
    <span
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={counts.percent}
      className={cn("block overflow-hidden rounded-full bg-raised", className)}
    >
      <span className={cn("block h-full", tone)} style={{ width: `${counts.percent}%` }} />
    </span>
  );
}
