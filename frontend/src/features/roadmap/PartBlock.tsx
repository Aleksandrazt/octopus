import { Trash2 } from "lucide-react";
import { useState } from "react";

import { IconButton } from "@/components/ui/Button";
import { Confirm } from "@/components/ui/Dialog";
import { cn } from "@/lib/cn";

import type { Counts, PlanPart } from "./api";
import { AddForm, EditableText, MoveButtons } from "./controls";
import {
  useCreateItem,
  useCreateSection,
  useRemovePart,
  useRemoveSection,
  useUpdatePart,
  useUpdateSection,
} from "./hooks";
import { ItemRow } from "./ItemRow";
import { partAnchor, PROGRESS_VIEWS, type VisiblePart, type VisibleSection } from "./progress";

interface PartBlockProps {
  readonly visible: VisiblePart;
  readonly index: number;
  readonly parts: ReadonlyArray<PlanPart>;
  /** Отбор включён: разделы раскрыты, добавление и перестановка скрыты, ведь соседи не видны */
  readonly filtering: boolean;
  /** Пункты можно переставлять: нет отбора и пункты идут в порядке раздела */
  readonly movable: boolean;
}

/** Часть плана с разделами; её можно переименовать, переставить и удалить */
export function PartBlock({ visible, index, parts, filtering, movable }: PartBlockProps) {
  const { part, sections } = visible;
  const update = useUpdatePart();
  const remove = useRemovePart();
  const createSection = useCreateSection();

  return (
    <section
      id={partAnchor(part.id_)}
      aria-label={part.title}
      className="flex scroll-mt-4 flex-col gap-3"
    >
      <div className="group/row flex items-center gap-2">
        <h2 className="flex min-w-0 flex-1 items-baseline gap-2 text-lg font-semibold">
          <EditableText
            value={part.title}
            label={`название части «${part.title}»`}
            onSave={(title) => update.mutate({ id: part.id_, changes: { title } })}
          />
          <span className="shrink-0 text-sm font-normal text-faint">
            {part.counts.done} из {part.counts.total}
          </span>
        </h2>
        {filtering ? null : (
          <MoveButtons
            name={part.title}
            index={index}
            count={parts.length}
            onMove={(position) => update.mutate({ id: part.id_, changes: { position } })}
          />
        )}
        <Confirm
          trigger={
            <IconButton label={`Удалить часть: ${part.title}`} className="size-7">
              <Trash2 className="size-3.5" />
            </IconButton>
          }
          title="Удалить часть?"
          description={`«${part.title}» удалится вместе со всеми разделами и пунктами.`}
          confirmLabel="Удалить"
          onConfirm={() => remove.mutate(part.id_)}
        />
      </div>
      {sections.map((visibleSection) => (
        <SectionCard
          key={visibleSection.section.id_}
          visible={visibleSection}
          index={part.sections.indexOf(visibleSection.section)}
          count={part.sections.length}
          parts={parts}
          filtering={filtering}
          movable={movable}
        />
      ))}
      {filtering ? null : (
        <AddForm
          label={`Новый раздел в части «${part.title}»`}
          placeholder="Новый раздел"
          onAdd={(title) => createSection.mutateAsync({ part_id: part.id_, title })}
        />
      )}
    </section>
  );
}

interface SectionCardProps {
  readonly visible: VisibleSection;
  readonly index: number;
  readonly count: number;
  readonly parts: ReadonlyArray<PlanPart>;
  readonly filtering: boolean;
  readonly movable: boolean;
}

/** Раздел с пунктами; сделанный свёрнут при открытии страницы, чтобы на виду было оставшееся */
function SectionCard({ visible, index, count, parts, filtering, movable }: SectionCardProps) {
  const { section, items } = visible;
  const [open, setOpen] = useState(section.progress !== "done");
  const update = useUpdateSection();
  const remove = useRemoveSection();
  const createItem = useCreateItem();
  const view = PROGRESS_VIEWS[section.progress];

  return (
    <details
      open={open || filtering}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="rounded-xl border border-line bg-panel"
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
      <div className="flex flex-col gap-2 px-4 pb-4">
        <div className="group/row flex flex-wrap items-center gap-1 border-b border-line pb-2 text-sm">
          <EditableText
            value={section.title}
            label={`название раздела «${section.title}»`}
            onSave={(title) => update.mutate({ id: section.id_, changes: { title } })}
            className="text-muted"
          />
          <select
            aria-label={`Перенести раздел «${section.title}» в часть`}
            value={parts.find((part) => part.sections.includes(section))?.id_}
            onChange={(event) =>
              update.mutate({ id: section.id_, changes: { part_id: event.target.value } })
            }
            className="h-7 max-w-40 rounded-md border border-line bg-canvas px-1.5 text-xs text-ink"
          >
            {parts.map((part) => (
              <option key={part.id_} value={part.id_}>
                {part.title}
              </option>
            ))}
          </select>
          {filtering ? null : (
            <MoveButtons
              name={section.title}
              index={index}
              count={count}
              onMove={(position) => update.mutate({ id: section.id_, changes: { position } })}
            />
          )}
          <Confirm
            trigger={
              <IconButton label={`Удалить раздел: ${section.title}`} className="size-7">
                <Trash2 className="size-3.5" />
              </IconButton>
            }
            title="Удалить раздел?"
            description={`«${section.title}» удалится вместе с пунктами: ${section.items.length}.`}
            confirmLabel="Удалить"
            onConfirm={() => remove.mutate(section.id_)}
          />
        </div>
        {items.length ? (
          <ul aria-label={section.title} className="flex flex-col">
            {items.map((item) => (
              <ItemRow
                key={item.id_}
                item={item}
                sectionId={section.id_}
                index={section.items.indexOf(item)}
                count={section.items.length}
                movable={movable}
                parts={parts}
              />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-faint">Пунктов пока нет</p>
        )}
        <AddForm
          label={`Новый пункт в разделе «${section.title}»`}
          placeholder="Новый пункт"
          onAdd={(text) => createItem.mutateAsync({ section_id: section.id_, text })}
        />
      </div>
    </details>
  );
}

export function ProgressBar({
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
