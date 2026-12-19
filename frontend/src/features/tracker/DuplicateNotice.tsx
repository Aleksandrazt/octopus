import { InlineNotice } from "@/components/ui";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

import { distinction, findDuplicates } from "./duplicates";
import { useSimilarItems } from "./hooks";
import type { TrackerShelf } from "./options";

/** Пауза перед поиском одноимённых: не спрашиваем сервер на каждую букву */
const DUPLICATE_CHECK_DELAY_MS = 400;

interface DuplicateNoticeProps {
  readonly shelf: TrackerShelf;
  readonly title: string;
  readonly creator: string | null;
  readonly url: string | null;
}

/**
 * Предупреждение в форме добавления: такая позиция уже есть во вкладке. Добавить её
 * всё равно можно — одноимённые подборки бывают и у одного канала
 */
export function DuplicateNotice({ shelf, title, creator, url }: DuplicateNoticeProps) {
  const debouncedTitle = useDebouncedValue(title, DUPLICATE_CHECK_DELAY_MS);
  const { data: similar = [] } = useSimilarItems(shelf.kinds, debouncedTitle);
  const duplicates = findDuplicates(similar, { title: debouncedTitle, creator, url });
  if (!duplicates.length) {
    return null;
  }
  return (
    <InlineNotice tone="info" title="Похоже, это уже есть">
      <ul className="flex flex-col gap-0.5">
        {duplicates.map((item) => (
          <li key={item.id}>
            «{item.title}» · {distinction(item)} · {shelf.statuses[item.status]}
          </li>
        ))}
      </ul>
    </InlineNotice>
  );
}
