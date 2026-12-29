import { MAX_IDS_PER_LIST, trackerApi, type TrackedItem } from "./api";

interface Batch {
  readonly ids: Set<string>;
  readonly items: Promise<ReadonlyMap<string, TrackedItem>>;
}

let collecting: Batch | null = null;

/** Новый набор: собирает UUID до конца текущего такта, затем запрашивает их разом */
function startBatch(): Batch {
  const ids = new Set<string>();
  const items = new Promise<void>((resolve) => setTimeout(resolve)).then(async () => {
    if (collecting?.ids === ids) {
      collecting = null;
    }
    const found = await trackerApi.byIds([...ids]);
    return new Map(found.map((item) => [item.id, item]));
  });
  return { ids, items };
}

/**
 * Прочитать позицию вместе с другими, запрошенными в тот же момент: страница мудбордов
 * со ссылками на трекер делает один запрос, а не по запросу на карточку
 */
export async function loadLinkedItem(id: string): Promise<TrackedItem | null> {
  if (!collecting || collecting.ids.size >= MAX_IDS_PER_LIST) {
    collecting = startBatch();
  }
  collecting.ids.add(id);
  return (await collecting.items).get(id) ?? null;
}
