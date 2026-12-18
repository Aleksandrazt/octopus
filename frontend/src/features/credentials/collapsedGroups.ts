import { useStoredSet } from "@/lib/useStoredSet";

/** Ключ localStorage со свёрнутыми группами списка учётных данных */
export const COLLAPSED_GROUPS_KEY = "octopus.credentials.collapsedGroups";

/** Свёрнутые группы списка; выбор переживает перезагрузку страницы */
export function useCollapsedGroups() {
  const { values, toggle } = useStoredSet(COLLAPSED_GROUPS_KEY);
  return { collapsed: values, toggle };
}
