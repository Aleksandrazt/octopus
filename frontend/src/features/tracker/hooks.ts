import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { trackerApi, type ItemDraft, type ItemFilter, type ItemSort, type TitleKind } from "./api";

export const trackerKeys = {
  all: ["tracker"] as const,
  list: (filter: ItemFilter, sort: ItemSort) => [...trackerKeys.all, "list", filter, sort] as const,
  top: (kinds: ReadonlyArray<TitleKind>) => [...trackerKeys.all, "top", kinds] as const,
  features: () => [...trackerKeys.all, "features"] as const,
};

/** Подключён ли дневник; пока ответа нет, кнопки дневника не показываются */
export function useDiaryConnected(): boolean {
  const query = useQuery({
    queryKey: trackerKeys.features(),
    queryFn: ({ signal }) => trackerApi.features(signal),
    staleTime: Infinity,
  });
  return query.data?.diary ?? false;
}

/** Позиции вкладки с подгрузкой следующих страниц по курсору */
export function useItemList(filter: ItemFilter, sort: ItemSort) {
  const query = useInfiniteQuery({
    queryKey: trackerKeys.list(filter, sort),
    queryFn: ({ pageParam, signal }) => trackerApi.list(filter, sort, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  return { ...query, items: query.data?.pages.flatMap((page) => page.items) ?? [] };
}

export function useTopCreators(kinds: ReadonlyArray<TitleKind>, enabled: boolean) {
  return useQuery({
    queryKey: trackerKeys.top(kinds),
    queryFn: ({ signal }) => trackerApi.topCreators(kinds, signal),
    enabled,
  });
}

/** Любая правка меняет списки и топ, поэтому перечитываем весь раздел */
export function useInvalidateTracker() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: trackerKeys.all });
}

function notifyError(error: Error) {
  toast.error(error.message);
}

export function useCreateItem() {
  const invalidate = useInvalidateTracker();
  return useMutation({
    mutationFn: (draft: ItemDraft) => trackerApi.create(draft),
    onSuccess: invalidate,
  });
}

export function useUpdateItem(id: string) {
  const invalidate = useInvalidateTracker();
  return useMutation({
    mutationFn: (changes: Partial<ItemDraft>) => trackerApi.update(id, changes),
    onSuccess: invalidate,
    onError: notifyError,
  });
}

export function useDeleteItem() {
  const invalidate = useInvalidateTracker();
  return useMutation({
    mutationFn: (id: string) => trackerApi.remove([id]),
    onSuccess: async () => {
      toast.success("Удалено");
      await invalidate();
    },
    onError: notifyError,
  });
}

export function useAddImages(itemId: string) {
  const invalidate = useInvalidateTracker();
  return useMutation({
    mutationFn: async (files: ReadonlyArray<File>) => {
      for (const file of files) {
        await trackerApi.addImage(itemId, file);
      }
    },
    onSettled: invalidate,
    onError: notifyError,
  });
}

export function useRemoveImage() {
  const invalidate = useInvalidateTracker();
  return useMutation({
    mutationFn: (id: string) => trackerApi.removeImage(id),
    onSuccess: invalidate,
    onError: notifyError,
  });
}

export function useImportLivelib() {
  const invalidate = useInvalidateTracker();
  return useMutation({
    mutationFn: (file: File) => trackerApi.importLivelib(file),
    onSuccess: async ({ created, skipped }) => {
      toast.success(`Импортировано книг: ${created}, уже были: ${skipped}`);
      await invalidate();
    },
    onError: notifyError,
  });
}

export function useAddToDiary() {
  const invalidate = useInvalidateTracker();
  return useMutation({
    mutationFn: (id: string) => trackerApi.addToDiary(id),
    onSuccess: async () => {
      toast.success("Запись добавлена в дневник");
      await invalidate();
    },
    onError: notifyError,
  });
}

/**
 * Сверить ссылки на дневник при открытии раздела и возврате на вкладку: запись могли
 * удалить в дневнике, тогда у карточки снова появится «Добавить в дневник»
 */
export function useSyncDiaryLinks(enabled: boolean) {
  const queryClient = useQueryClient();
  useQuery({
    // Ключ вне trackerKeys.all: перечитывание списков не должно запускать сверку снова
    queryKey: ["tracker-diary-links"],
    queryFn: async () => {
      const cleared = await trackerApi.syncDiaryLinks();
      if (cleared) {
        await queryClient.invalidateQueries({ queryKey: trackerKeys.all });
      }
      return cleared;
    },
    enabled,
    retry: false,
  });
}
