import type { Secret } from "./api";

export const NO_GROUP = "Без группы";

interface SecretSection {
  readonly title: string;
  readonly secrets: ReadonlyArray<Secret>;
}

/**
 * Порядок групп во всём разделе — в ленте записей, фильтре и подсказках формы:
 * по алфавиту по-русски, «Без группы» — последней
 */
export function compareGroups(a: string, b: string): number {
  if (a === NO_GROUP || b === NO_GROUP) {
    return Number(a === NO_GROUP) - Number(b === NO_GROUP);
  }
  return a.localeCompare(b, "ru");
}

/** Разложить записи по группам: группы по алфавиту, записи без группы в конце */
export function groupSecrets(secrets: ReadonlyArray<Secret>): ReadonlyArray<SecretSection> {
  const byGroup = new Map<string, Secret[]>();
  for (const secret of secrets) {
    const title = secret.group ?? NO_GROUP;
    byGroup.set(title, [...(byGroup.get(title) ?? []), secret]);
  }
  const titles = [...byGroup.keys()].sort(compareGroups);
  return titles.map((title) => ({ title, secrets: byGroup.get(title) ?? [] }));
}
