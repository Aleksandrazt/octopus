import { Copy, Download, FileDown, FileUp } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";

import { SECTIONS } from "@/app/sections";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { SectionIcon } from "@/components/ui/SectionIcon";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/cn";
import { downloadText } from "@/lib/download";

import type { Roadmap } from "./api";
import { AddForm } from "./controls";
import { useCreatePart, useExportMarkdown, useImportDocument, useRoadmap } from "./hooks";
import { PartBlock, ProgressBar } from "./PartBlock";
import {
  DEFAULT_FILTERS,
  filterParams,
  isFiltering,
  partAnchor,
  PRIORITY_FILTERS,
  readFilters,
  SORTS,
  STATUS_FILTERS,
  visibleParts,
  type PriorityFilter,
  type RoadmapFilters,
  type SortKey,
  type StatusFilter,
} from "./progress";

const EXPORT_FILE = "progress-plans.md";

const modifiedFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
});

/** Планы проекта: прогресс, этапы и правка частей, разделов и пунктов с отбором */
export function RoadmapPage() {
  const { data: roadmap, isPending, isError, error } = useRoadmap();
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  const onFilters = (next: RoadmapFilters) => setParams(filterParams(next), { replace: true });

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
        <SectionIcon section={SECTIONS.roadmap} />
        <span className="text-sm font-medium">{SECTIONS.roadmap.title}</span>
        <div className="ml-auto flex min-w-0 items-center gap-3">
          {roadmap?.modifiedAt ? (
            <span className="truncate text-xs text-faint">
              Изменено {modifiedFormat.format(roadmap.modifiedAt)}
            </span>
          ) : null}
          {roadmap?.parts.length ? <ExportButton /> : null}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-6 md:px-8">
          {isPending ? <p className="text-muted">Загрузка…</p> : null}
          {isError ? (
            <p role="alert" className="text-red-300">
              Не удалось загрузить планы: {error.message}
            </p>
          ) : null}
          {roadmap && roadmap.parts.length === 0 ? <EmptyRoadmap /> : null}
          {roadmap && roadmap.parts.length > 0 ? (
            <RoadmapView roadmap={roadmap} filters={filters} onFilters={onFilters} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function RoadmapView({
  roadmap,
  filters,
  onFilters,
}: {
  readonly roadmap: Roadmap;
  readonly filters: RoadmapFilters;
  readonly onFilters: (filters: RoadmapFilters) => void;
}) {
  const createPart = useCreatePart();
  const filtering = isFiltering(filters);
  const parts = visibleParts(roadmap.parts, filters);

  /** Новая часть пуста и под отбор не попадёт: отбор сбрасывается, и страница листается к ней */
  async function addPart(title: string) {
    const id = await createPart.mutateAsync({ title });
    if (filtering) onFilters(DEFAULT_FILTERS);
    // В jsdom тестов прокрутки нет, поэтому вызов необязательный
    requestAnimationFrame(() =>
      document.getElementById(partAnchor(id))?.scrollIntoView?.({ block: "start" }),
    );
  }

  return (
    <>
      <section aria-label="Общий прогресс" className="flex flex-col gap-2">
        <ProgressBar counts={roadmap.counts} className="h-2.5" />
        <p className="text-sm text-muted">
          Сделано <b className="text-ink">{roadmap.counts.done}</b> из {roadmap.counts.total}{" "}
          пунктов · {roadmap.counts.percent}%
        </p>
      </section>
      {roadmap.stages.length ? <Stages stages={roadmap.stages} /> : null}
      <Toolbar filters={filters} onFilters={onFilters} />
      <AddForm
        label="Новая часть"
        placeholder="Новая часть плана, например «Идеи»"
        onAdd={addPart}
      />
      {parts.length === 0 ? (
        <p className="py-8 text-center text-muted">Под отбор ничего не подходит</p>
      ) : null}
      {parts.map((visible) => (
        <PartBlock
          key={visible.part.id_}
          visible={visible}
          index={roadmap.parts.indexOf(visible.part)}
          parts={roadmap.parts}
          filtering={filtering}
          movable={filters.sort === "order" && !filtering}
        />
      ))}
    </>
  );
}

function Toolbar({
  filters,
  onFilters,
}: {
  readonly filters: RoadmapFilters;
  readonly onFilters: (filters: RoadmapFilters) => void;
}) {
  const set = (changes: Partial<RoadmapFilters>) => onFilters({ ...filters, ...changes });
  return (
    <div role="search" aria-label="Отбор пунктов" className="flex flex-col gap-3">
      <nav aria-label="Состояние" className="flex flex-wrap gap-1">
        {(Object.keys(STATUS_FILTERS) as StatusFilter[]).map((key) => (
          <Chip key={key} active={filters.status === key} onClick={() => set({ status: key })}>
            {STATUS_FILTERS[key].label}
          </Chip>
        ))}
        <Chip
          active={filters.hideDone}
          onClick={() => set({ hideDone: !filters.hideDone })}
          className="ml-auto"
        >
          Скрыть сделанное
        </Chip>
      </nav>
      <div className="flex flex-wrap gap-2">
        <Input
          type="search"
          aria-label="Поиск по пунктам"
          placeholder="Поиск по пунктам"
          value={filters.query}
          onChange={(event) => set({ query: event.target.value })}
          className="min-w-48 flex-1"
        />
        <Select
          aria-label="Отбор по приоритету"
          value={filters.priority}
          onChange={(event) => set({ priority: event.target.value as PriorityFilter })}
          className="w-auto"
        >
          {(Object.keys(PRIORITY_FILTERS) as PriorityFilter[]).map((key) => (
            <option key={key} value={key}>
              {PRIORITY_FILTERS[key].label}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Порядок пунктов"
          value={filters.sort}
          onChange={(event) => set({ sort: event.target.value as SortKey })}
          className="w-auto"
        >
          {(Object.keys(SORTS) as SortKey[]).map((key) => (
            <option key={key} value={key}>
              {SORTS[key].label}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}

function Chip({
  active,
  onClick,
  className,
  children,
}: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly className?: string;
  readonly children: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 items-center rounded-full border border-line px-3 text-sm text-muted hover:text-ink",
        active && "border-lime-400/70 bg-lime-500/15 text-ink",
        className,
      )}
    >
      {children}
    </button>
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

/** Пустые планы: перенести их из docs/progress.md или начать с первой части */
function EmptyRoadmap() {
  const importDocument = useImportDocument();
  const createPart = useCreatePart();
  return (
    <section
      aria-label="Планов пока нет"
      className="flex flex-col gap-4 rounded-xl border border-line bg-panel p-6"
    >
      <h1 className="text-lg font-semibold">Планов пока нет</h1>
      <p className="text-sm text-muted">
        Перенеси пункты из <code>docs/progress.md</code>: части, разделы, флажки и карта этапов
        попадут в базу, а дальше планы правятся здесь. Или начни с пустой части.
      </p>
      <div>
        <Button
          variant="primary"
          disabled={importDocument.isPending}
          onClick={() => importDocument.mutate()}
        >
          <FileUp className="size-4" />
          Перенести из docs/progress.md
        </Button>
      </div>
      <AddForm
        label="Новая часть"
        placeholder="Название части"
        onAdd={(title) => createPart.mutateAsync({ title })}
      />
    </section>
  );
}

/** Выгрузка планов в Markdown, чтобы обновить docs/progress.md в репозитории */
function ExportButton() {
  const [markdown, setMarkdown] = useState<string | null>(null);
  const exportMarkdown = useExportMarkdown();

  async function copy(text: string) {
    try {
      await copyText(text);
      toast.success("Скопировано");
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <>
      <Button
        variant="ghost"
        className="shrink-0"
        disabled={exportMarkdown.isPending}
        onClick={() => exportMarkdown.mutate(undefined, { onSuccess: setMarkdown })}
      >
        <FileDown className="size-4" />В Markdown
      </Button>
      <Dialog
        open={markdown !== null}
        onOpenChange={(open) => (open ? undefined : setMarkdown(null))}
        title="Планы в Markdown"
        description="Замени этим текстом части с пунктами в docs/progress.md и закоммить."
        closeOnOutsideClick
        wide
      >
        <Textarea
          readOnly
          aria-label="Планы в Markdown"
          value={markdown ?? ""}
          className="h-[60vh] font-mono text-xs"
        />
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={() => copy(markdown ?? "")}>
            <Copy className="size-4" />
            Скопировать
          </Button>
          <Button variant="primary" onClick={() => downloadText(EXPORT_FILE, markdown ?? "")}>
            <Download className="size-4" />
            Скачать {EXPORT_FILE}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
