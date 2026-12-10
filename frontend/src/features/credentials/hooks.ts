import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { copyText } from "@/lib/clipboard";

import { credentialsApi, type NewSecret, type SecretChanges, type SecretFilter } from "./api";

export const secretKeys = {
  all: ["credentials"] as const,
  lists: () => [...secretKeys.all, "list"] as const,
  list: (filter: SecretFilter) => [...secretKeys.lists(), filter] as const,
  detail: (id: string) => [...secretKeys.all, "detail", id] as const,
};

/** Открытые значения не держим в кэше мутаций после того, как компонент их отпустил */
const NO_CACHE = { gcTime: 0 } as const;

/** Список записей с подгрузкой следующих страниц по курсору */
export function useSecretList(filter: SecretFilter) {
  const query = useInfiniteQuery({
    queryKey: secretKeys.list(filter),
    queryFn: ({ pageParam, signal }) => credentialsApi.list(filter, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  return { ...query, secrets: query.data?.pages.flatMap((page) => page.items) ?? [] };
}

export function useSecret(id: string) {
  return useQuery({
    queryKey: secretKeys.detail(id),
    queryFn: ({ signal }) => credentialsApi.read(id, signal),
  });
}

function useInvalidateSecrets() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: secretKeys.all });
}

export function useCreateSecret() {
  const invalidate = useInvalidateSecrets();
  return useMutation({
    mutationFn: (secret: NewSecret) => credentialsApi.create(secret),
    onSuccess: invalidate,
  });
}

export function useUpdateSecret(id: string) {
  const invalidate = useInvalidateSecrets();
  return useMutation({
    mutationFn: (changes: SecretChanges) => credentialsApi.update(id, changes),
    onSuccess: invalidate,
  });
}

/**
 * Удалённую запись убираем из кэша, а не перечитываем: иначе открытая карточка
 * получит 404 и на мгновение покажет ошибку
 */
export function useDeleteSecret() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => credentialsApi.remove([id]),
    onSuccess: async (_deleted, id) => {
      queryClient.removeQueries({ queryKey: secretKeys.detail(id) });
      await queryClient.invalidateQueries({ queryKey: secretKeys.lists() });
    },
  });
}

/** Значение запрашивается по кнопке «Показать» и живёт только в состоянии мутации */
export function useRevealSecret() {
  return useMutation({
    ...NO_CACHE,
    mutationFn: (id: string) => credentialsApi.reveal(id),
    onError: (error) => toast.error(error.message),
  });
}

/** Копирует открытое значение записи, не показывая его на экране */
export function useCopySecretValue() {
  return useMutation({
    ...NO_CACHE,
    mutationFn: async (id: string) => copyText(await credentialsApi.reveal(id)),
    onSuccess: () => toast.success("Значение скопировано"),
    onError: (error) => toast.error(error.message),
  });
}
