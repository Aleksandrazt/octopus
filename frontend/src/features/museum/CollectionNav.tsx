import { X } from "lucide-react";
import { useState, type ReactNode } from "react";

import { cn } from "@/lib/cn";

import type { Group, WorkFilter } from "./api";
import { ArtworkImage } from "./Artwork";
import { useOverview } from "./hooks";
import { centuryLabel, KIND_LABELS, worksWord } from "./options";

/** Сколько авторов и тегов показывать до кнопки «Ещё» */
const GROUP_PREVIEW = 8;

/** Отбор коллекции, который меняют навигация и метки активных фильтров */
export type FilterKey = "kind" | "author" | "tag" | "century" | "place";

interface NavProps {
  readonly filter: WorkFilter;
  readonly onChoose: (key: FilterKey, value: string | number | undefined) => void;
}

/** Обобщения коллекции: группы с числом работ; повторный выбор снимает отбор */
export function CollectionNav({ filter, onChoose }: NavProps) {
  const { data: overview } = useOverview();
  if (!overview) {
    return null;
  }
  return (
    <nav aria-label="Навигация по коллекции" className="flex flex-col gap-5 text-sm">
      <p className="text-muted">
        В музее <span className="font-semibold text-ink">{overview.total}</span>{" "}
        {worksWord(overview.total)}
      </p>
      <GroupList
        title="Авторы"
        groups={overview.authors}
        selected={(key) => key.toLowerCase() === filter.author?.toLowerCase()}
        label={(key) => key}
        onPick={(key) => onChoose("author", key)}
        withCovers
      />
      <GroupList
        title="Виды"
        groups={overview.kinds}
        selected={(key) => key === filter.kind}
        label={(key) => KIND_LABELS[key]}
        onPick={(key) => onChoose("kind", key)}
      />
      <GroupList
        title="Эпохи"
        groups={[...overview.centuries].sort((a, b) => a.key - b.key)}
        selected={(key) => key === filter.century}
        label={centuryLabel}
        onPick={(key) => onChoose("century", key)}
      />
      <GroupList
        title="Теги"
        groups={overview.tags}
        selected={(key) => key === filter.tag}
        label={(key) => `#${key}`}
        onPick={(key) => onChoose("tag", key)}
      />
      <GroupList
        title="Где увидела"
        groups={overview.places}
        selected={(key) => key.toLowerCase() === filter.seenAt?.toLowerCase()}
        label={(key) => key}
        onPick={(key) => onChoose("place", key)}
      />
    </nav>
  );
}

interface GroupListProps<K> {
  readonly title: string;
  readonly groups: ReadonlyArray<Group<K>>;
  readonly selected: (key: K) => boolean;
  readonly label: (key: K) => string;
  readonly onPick: (key: K) => void;
  /** Показывать миниатюру последней работы группы, как у авторов */
  readonly withCovers?: boolean;
}

function GroupList<K extends string | number>({
  title,
  groups,
  selected,
  label,
  onPick,
  withCovers = false,
}: GroupListProps<K>) {
  const [expanded, setExpanded] = useState(false);
  if (!groups.length) {
    return null;
  }
  const visible = expanded ? groups : groups.slice(0, GROUP_PREVIEW);
  return (
    <section aria-label={title} className="flex flex-col gap-1">
      <h2 className="text-xs font-semibold tracking-wide text-faint uppercase">{title}</h2>
      <ul className="flex flex-col">
        {visible.map((group) => (
          <li key={group.key}>
            <button
              type="button"
              aria-pressed={selected(group.key)}
              onClick={() => onPick(group.key)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-muted transition-colors hover:bg-raised/60 hover:text-ink",
                selected(group.key) && "bg-section-museum/15 text-ink",
              )}
            >
              {withCovers ? (
                <ArtworkImage
                  imageId={group.coverImageId}
                  alt=""
                  className="size-6 shrink-0 rounded"
                />
              ) : null}
              <span className="min-w-0 flex-1 truncate">{label(group.key)}</span>
              <span className="text-xs text-faint">{group.count}</span>
            </button>
          </li>
        ))}
      </ul>
      {groups.length > GROUP_PREVIEW ? (
        <button
          type="button"
          className="self-start px-2 text-xs text-accent hover:underline"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Свернуть" : `Ещё ${groups.length - GROUP_PREVIEW}`}
        </button>
      ) : null}
    </section>
  );
}

/** Выбранные отборы плашками: крестик снимает отбор */
export function ActiveFilters({ filter, onChoose }: NavProps) {
  const chips: ReadonlyArray<[FilterKey, string | undefined]> = [
    ["author", filter.author],
    ["kind", filter.kind && KIND_LABELS[filter.kind]],
    ["century", filter.century === undefined ? undefined : centuryLabel(filter.century)],
    ["tag", filter.tag && `#${filter.tag}`],
    ["place", filter.seenAt],
  ];
  return chips
    .filter(([, text]) => text)
    .map(([key, text]) => (
      <FilterChip key={key} onRemove={() => onChoose(key, undefined)}>
        {text}
      </FilterChip>
    ));
}

function FilterChip({
  children,
  onRemove,
}: {
  readonly children: ReactNode;
  readonly onRemove: () => void;
}) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-section-museum/15 py-1 pr-1 pl-3 text-sm">
      {children}
      <button
        type="button"
        aria-label={`Снять отбор: ${String(children)}`}
        className="rounded-full p-0.5 hover:bg-white/10"
        onClick={onRemove}
      >
        <X className="size-3.5" />
      </button>
    </span>
  );
}
