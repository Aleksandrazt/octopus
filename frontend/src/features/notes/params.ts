import { useSearchParams } from "react-router";

import { NOTE_KINDS, type NoteFilter, type NoteKind, type NotePlace } from "./api";

function isKind(value: string): value is NoteKind {
  return NOTE_KINDS.some((kind) => kind === value);
}

/** Место в адресе: inbox, id папки или ничего для всех записей */
function parsePlace(value: string | null): NotePlace {
  if (!value) {
    return "all";
  }
  return value === "inbox" ? "inbox" : { folderId: value };
}

export function placeParam(place: NotePlace): string {
  if (typeof place !== "string") {
    return place.folderId;
  }
  return place === "all" ? "" : place;
}

/**
 * Отбор и открытая запись живут в адресе: раздел открывается в том же виде после
 * перезагрузки, а план дня ведёт прямо на запись по ?note=
 */
export function useNoteParams() {
  const [params, setParams] = useSearchParams();
  const filter: Omit<NoteFilter, "search"> = {
    place: parsePlace(params.get("place")),
    kinds: (params.get("kind") ?? "").split(",").filter(isKind),
    tag: params.get("tag") ?? undefined,
    dayPlan: params.get("day") === "1",
    archived: params.get("archived") === "1",
  };

  const update = (changes: Record<string, string>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        Object.entries(changes).forEach(([key, value]) =>
          value ? next.set(key, value) : next.delete(key),
        );
        return next;
      },
      { replace: true },
    );

  return { filter, openNoteId: params.get("note"), update };
}
