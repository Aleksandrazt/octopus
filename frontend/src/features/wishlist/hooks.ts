import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { wishlistApi, type WishDraft, type WishFilter, type WishSort } from "./api";

export const wishKeys = {
  all: ["wishlist"] as const,
  lists: () => [...wishKeys.all, "list"] as const,
  list: (filter: WishFilter, sort: WishSort) => [...wishKeys.lists(), filter, sort] as const,
  categories: () => [...wishKeys.all, "categories"] as const,
  totals: (filter: WishFilter) => [...wishKeys.all, "totals", filter] as const,
};

/** Список покупок с подгрузкой следующих страниц по курсору */
export function useWishList(filter: WishFilter, sort: WishSort) {
  const query = useInfiniteQuery({
    queryKey: wishKeys.list(filter, sort),
    queryFn: ({ pageParam, signal }) => wishlistApi.list(filter, sort, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  return { ...query, wishes: query.data?.pages.flatMap((page) => page.items) ?? [] };
}

export function useCategories() {
  return useQuery({
    queryKey: wishKeys.categories(),
    queryFn: ({ signal }) => wishlistApi.categories(signal),
  });
}

export function useTotals(filter: WishFilter) {
  return useQuery({
    queryKey: wishKeys.totals(filter),
    queryFn: ({ signal }) => wishlistApi.totals(filter, signal),
  });
}

/** Любая правка меняет список, категории и суммы, поэтому перечитываем весь раздел */
function useInvalidateWishes() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: wishKeys.all });
}

function notifyError(error: Error) {
  toast.error(error.message);
}

export function useCreateWish() {
  const invalidate = useInvalidateWishes();
  return useMutation({
    mutationFn: (draft: WishDraft) => wishlistApi.create(draft),
    onSuccess: async () => {
      toast.success("Покупка добавлена");
      await invalidate();
    },
  });
}

export function useUpdateWish(id: string) {
  const invalidate = useInvalidateWishes();
  return useMutation({
    mutationFn: (changes: Partial<WishDraft>) => wishlistApi.update(id, changes),
    onSuccess: invalidate,
  });
}

/** Быстрая смена статуса из строки списка: «Куплено» или «Вернуть в список» */
export function useChangeStatus(id: string) {
  const invalidate = useInvalidateWishes();
  return useMutation({
    mutationFn: (status: WishDraft["status"]) => wishlistApi.update(id, { status }),
    onSuccess: async (_result, status) => {
      toast.success(status === "purchased" ? "Отмечено купленным" : "Возвращено в список");
      await invalidate();
    },
    onError: notifyError,
  });
}

export function useDeleteWish() {
  const invalidate = useInvalidateWishes();
  return useMutation({
    mutationFn: (id: string) => wishlistApi.remove([id]),
    onSuccess: async () => {
      toast.success("Покупка удалена");
      await invalidate();
    },
    onError: notifyError,
  });
}
