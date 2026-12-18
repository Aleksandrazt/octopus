import type { PlanItem } from "./api";
import type { Prefill } from "./SuggestionList";

/**
 * Ключ дела для сверки подсказки с планом: подсказка из раздела узнаётся по источнику
 * и ссылке, своя заготовка — по названию
 */
export function plannedKey({
  source,
  sourceRef,
  title,
}: Pick<Prefill, "source" | "sourceRef" | "title">): string {
  return sourceRef === null
    ? `title:${title.trim().toLocaleLowerCase("ru")}`
    : `${source}:${sourceRef}`;
}

/** Ключи всех дел дня: по ним подсказка показывает, что она уже в плане */
export function plannedKeys(items: ReadonlyArray<PlanItem>): ReadonlySet<string> {
  return new Set(
    items.flatMap((item) => [
      plannedKey({ source: "manual", sourceRef: null, title: item.title }),
      ...(item.sourceRef === null ? [] : [`${item.source}:${item.sourceRef}`]),
    ]),
  );
}
