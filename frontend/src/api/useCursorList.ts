import { type QueryKey, useInfiniteQuery } from "@tanstack/react-query";

import type { CursorPage } from "./common";

/** Первая страница запрашивается без курсора */
const FIRST_PAGE: string | undefined = undefined;

/** Загрузка одной страницы по курсору; без курсора — первая страница */
type PageLoader<T> = (cursor: string | undefined, signal: AbortSignal) => Promise<CursorPage<T>>;

interface CursorListOptions<T> {
  /** Пока false, список не запрашивается */
  readonly enabled?: boolean;
  /** Через сколько миллисекунд перечитать список по уже загруженным страницам; false — не надо */
  readonly refetchEvery?: (pages: ReadonlyArray<CursorPage<T>> | undefined) => number | false;
}

/**
 * Список с подгрузкой следующих страниц по курсору: items — записи всех загруженных
 * страниц подряд, fetchNextPage и hasNextPage — от TanStack Query
 */
export function useCursorList<T>(
  queryKey: QueryKey,
  loadPage: PageLoader<T>,
  { enabled, refetchEvery }: CursorListOptions<T> = {},
) {
  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam, signal }) => loadPage(pageParam, signal),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled,
    refetchInterval: refetchEvery && ((current) => refetchEvery(current.state.data?.pages)),
  });
  return { ...query, items: query.data?.pages.flatMap((page) => page.items) ?? [] };
}
