import type { SlotContracts } from "@/app/slotRegistry";
import { isOneOf } from "@/lib/choices";

import { TITLE_KINDS } from "./api";
import { usePublicationsConnected, useSyncPublicationKinds } from "./hooks";
import { KIND_LABELS } from "./options";

/** Название выбранного вида для кнопки отбора; заодно сверяет виды постов, пока меню закрыто */
export function PublicationTypeName({ selected, refresh }: SlotContracts["publicationTypeName"]) {
  useSyncPublicationKinds(usePublicationsConnected(), refresh);
  return isOneOf(TITLE_KINDS, selected) ? KIND_LABELS[selected] : selected;
}
