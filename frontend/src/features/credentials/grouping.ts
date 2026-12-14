import type { Secret } from "./api";

export const NO_GROUP = "Без группы";

interface SecretSection {
  readonly title: string;
  readonly secrets: ReadonlyArray<Secret>;
}

/** Разложить записи по группам: группы по алфавиту, записи без группы в конце */
export function groupSecrets(secrets: ReadonlyArray<Secret>): ReadonlyArray<SecretSection> {
  const byGroup = new Map<string, Secret[]>();
  for (const secret of secrets) {
    const title = secret.group ?? NO_GROUP;
    byGroup.set(title, [...(byGroup.get(title) ?? []), secret]);
  }
  const titles = [...byGroup.keys()].sort((a, b) =>
    a === NO_GROUP ? 1 : b === NO_GROUP ? -1 : a.localeCompare(b, "ru"),
  );
  return titles.map((title) => ({ title, secrets: byGroup.get(title) ?? [] }));
}
