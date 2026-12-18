import { useQuery } from "@tanstack/react-query";

import { useSectionMutation } from "@/api/mutations";
import { useCursorList } from "@/api/useCursorList";

import { wishlistApi, type WishDraft, type WishFilter, type WishSort } from "./api";

const wishKeys = {
  all: ["wishlist"] as const,
  lists: () => [...wishKeys.all, "list"] as const,
  list: (filter: WishFilter, sort: WishSort) => [...wishKeys.lists(), filter, sort] as const,
  categories: () => [...wishKeys.all, "categories"] as const,
  totals: (filter: WishFilter) => [...wishKeys.all, "totals", filter] as const,
};

/** Список покупок с подгрузкой следующих страниц по курсору */
export function useWishList(filter: WishFilter, sort: WishSort) {
  const list = useCursorList(wishKeys.list(filter, sort), (cursor, signal) =>
    wishlistApi.list(filter, sort, cursor, signal),
  );
  return { ...list, wishes: list.items };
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
export function useCreateWish() {
  // Ошибку показывает форма
  return useSectionMutation((draft: WishDraft) => wishlistApi.create(draft), {
    invalidate: wishKeys.all,
    success: "Покупка добавлена",
    silent: true,
  });
}

export function useUpdateWish(id: string) {
  return useSectionMutation((changes: Partial<WishDraft>) => wishlistApi.update(id, changes), {
    invalidate: wishKeys.all,
    silent: true,
  });
}

/** Быстрая смена статуса из строки списка: «Куплено» или «Вернуть в список» */
export function useChangeStatus(id: string) {
  return useSectionMutation((status: WishDraft["status"]) => wishlistApi.update(id, { status }), {
    invalidate: wishKeys.all,
    success: (status) => (status === "purchased" ? "Отмечено купленным" : "Возвращено в список"),
  });
}

export function useDeleteWish() {
  return useSectionMutation((id: string) => wishlistApi.remove(id), {
    invalidate: wishKeys.all,
    success: "Покупка удалена",
  });
}
