import type { SlotContracts } from "@/app/slotRegistry";
import { FilterGroup, FilterOption } from "@/components/ui";

import { TITLE_KINDS } from "./api";
import { usePublicationsConnected, useSyncPublicationKinds } from "./hooks";
import { KIND_LABELS } from "./options";

/** Отбор публикаций по виду позиции; видны только виды, о которых есть посты, и выбранный */
export function PublicationTypeFilter({
  types,
  selected,
  onChoose,
  refresh,
}: SlotContracts["publicationTypeFilter"]) {
  useSyncPublicationKinds(usePublicationsConnected(), refresh);
  const kinds = TITLE_KINDS.filter((kind) => kind === selected || types.includes(kind));
  if (!kinds.length) {
    return null;
  }
  return (
    <FilterGroup nested label="Тип из трекера">
      {kinds.map((kind) => (
        <FilterOption
          key={kind}
          selected={kind === selected}
          onSelect={() => onChoose(kind === selected ? undefined : kind)}
        >
          {KIND_LABELS[kind]}
        </FilterOption>
      ))}
    </FilterGroup>
  );
}
