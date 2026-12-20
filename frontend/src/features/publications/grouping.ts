import { SOURCE_KINDS, type Publication, type SourceKind } from "./api";
import { publicationSource } from "./sources";

export interface SourceGroup {
  readonly kind: SourceKind;
  readonly publications: ReadonlyArray<Publication>;
}

/**
 * Разложить публикации по источникам в порядке SOURCE_KINDS; внутри группы порядок
 * списка сохраняется, пустых групп нет
 */
export function groupBySource(publications: ReadonlyArray<Publication>): SourceGroup[] {
  return SOURCE_KINDS.map((kind) => ({
    kind,
    publications: publications.filter(
      (publication) => publicationSource(publication.sourceKey).kind === kind,
    ),
  })).filter((group) => group.publications.length > 0);
}
