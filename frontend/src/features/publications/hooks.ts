import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  publicationsApi,
  type AIProvider,
  type Illustration,
  type PublicationChanges,
  type PublicationStatus,
  type PublishRequest,
  type QuoteDraft,
  type ReviewKind,
} from "./api";

export const publicationKeys = {
  all: ["publications"] as const,
  list: (statuses: ReadonlyArray<PublicationStatus>) =>
    [...publicationKeys.all, "list", statuses] as const,
  detail: (id: string) => [...publicationKeys.all, "detail", id] as const,
  versions: (id: string) => [...publicationKeys.all, "versions", id] as const,
  reviews: (id: string) => [...publicationKeys.all, "reviews", id] as const,
  providers: () => [...publicationKeys.all, "providers"] as const,
  features: () => [...publicationKeys.all, "features"] as const,
};

function notifyError(error: Error) {
  toast.error(error.message);
}

export function usePublicationList(statuses: ReadonlyArray<PublicationStatus>) {
  const query = useInfiniteQuery({
    queryKey: publicationKeys.list(statuses),
    queryFn: ({ pageParam, signal }) => publicationsApi.list(statuses, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  return { ...query, publications: query.data?.pages.flatMap((page) => page.items) ?? [] };
}

export function usePublication(id: string) {
  return useQuery({
    queryKey: publicationKeys.detail(id),
    queryFn: ({ signal }) => publicationsApi.get(id, signal),
  });
}

export function useVersions(id: string) {
  return useQuery({
    queryKey: publicationKeys.versions(id),
    queryFn: ({ signal }) => publicationsApi.versions(id, signal),
  });
}

export function useReviews(id: string) {
  return useQuery({
    queryKey: publicationKeys.reviews(id),
    queryFn: ({ signal }) => publicationsApi.reviews(id, signal),
  });
}

export function useProviders() {
  return useQuery({
    queryKey: publicationKeys.providers(),
    queryFn: ({ signal }) => publicationsApi.providers(signal),
  });
}

/** Подключён ли дневник к публикациям; пока ответа нет, кнопки дневника не показываются */
export function usePublicationsDiaryConnected(): boolean {
  const query = useQuery({
    queryKey: publicationKeys.features(),
    queryFn: ({ signal }) => publicationsApi.features(signal),
    staleTime: Infinity,
  });
  return query.data?.diary ?? false;
}

function useInvalidatePublications() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: publicationKeys.all });
}

export function useCreatePublication() {
  const invalidate = useInvalidatePublications();
  return useMutation({
    mutationFn: () => publicationsApi.create(),
    onSuccess: invalidate,
    onError: notifyError,
  });
}

/**
 * Правка заголовка, текста или статуса. Перечитываем только списки: текст в открытом
 * редакторе главнее ответа сервера, иначе автосохранение сбивало бы курсор
 */
export function useUpdatePublication(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (changes: PublicationChanges) => publicationsApi.update(id, changes),
    onSuccess: (_, changes) => {
      if (changes.status !== undefined || changes.postUrl !== undefined) {
        void queryClient.invalidateQueries({ queryKey: publicationKeys.detail(id) });
      }
      return queryClient.invalidateQueries({
        queryKey: [...publicationKeys.all, "list"],
      });
    },
    onError: notifyError,
  });
}

export function useDeletePublication() {
  const invalidate = useInvalidatePublications();
  return useMutation({
    mutationFn: (id: string) => publicationsApi.remove([id]),
    onSuccess: async () => {
      toast.success("Удалено");
      await invalidate();
    },
    onError: notifyError,
  });
}

export function usePublish(id: string) {
  const invalidate = useInvalidatePublications();
  return useMutation({
    mutationFn: (request: PublishRequest) => publicationsApi.publish(id, request),
    onSuccess: async ({ diaryEntryId, diaryError }) => {
      if (diaryError) {
        toast.warning(`Пост отмечен выложенным, но запись в дневник не добавлена: ${diaryError}`);
      } else {
        toast.success(diaryEntryId ? "Выложено, запись добавлена в дневник" : "Выложено");
      }
      await invalidate();
    },
    onError: notifyError,
  });
}

export function useAddToDiary(id: string) {
  const invalidate = useInvalidatePublications();
  return useMutation({
    mutationFn: () => publicationsApi.addToDiary(id),
    onSuccess: async () => {
      toast.success("Запись добавлена в дневник");
      await invalidate();
    },
    onError: notifyError,
  });
}

/** Перечитать публикацию со всем, что к ней прикреплено */
function useInvalidateDetail(id: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: publicationKeys.detail(id) }),
      queryClient.invalidateQueries({ queryKey: [...publicationKeys.all, "list"] }),
    ]);
}

export function useAddIllustrations(publicationId: string) {
  const invalidate = useInvalidateDetail(publicationId);
  return useMutation({
    mutationFn: async (files: ReadonlyArray<File>) => {
      for (const file of files) {
        await publicationsApi.addIllustration(publicationId, file);
      }
    },
    onSettled: invalidate,
    onError: notifyError,
  });
}

export function useUpdateIllustration(publicationId: string) {
  const invalidate = useInvalidateDetail(publicationId);
  return useMutation({
    mutationFn: ({ id, ...changes }: { id: string; position?: number; caption?: string | null }) =>
      publicationsApi.updateIllustration(id, changes),
    onSettled: invalidate,
    onError: notifyError,
  });
}

/** Поменять две картинки местами: сервис хранит позицию у каждой отдельно */
export function useSwapIllustrations(publicationId: string) {
  const invalidate = useInvalidateDetail(publicationId);
  return useMutation({
    mutationFn: async ([first, second]: readonly [Illustration, Illustration]) => {
      await publicationsApi.updateIllustration(first.id, { position: second.position });
      await publicationsApi.updateIllustration(second.id, { position: first.position });
    },
    onSettled: invalidate,
    onError: notifyError,
  });
}

export function useRemoveIllustration(publicationId: string) {
  const invalidate = useInvalidateDetail(publicationId);
  return useMutation({
    mutationFn: (id: string) => publicationsApi.removeIllustration(id),
    onSuccess: invalidate,
    onError: notifyError,
  });
}

export function useAddQuote(publicationId: string) {
  const invalidate = useInvalidateDetail(publicationId);
  return useMutation({
    mutationFn: (quote: QuoteDraft) => publicationsApi.addQuote(publicationId, quote),
    onSuccess: invalidate,
    onError: notifyError,
  });
}

export function useUpdateQuote(publicationId: string) {
  const invalidate = useInvalidateDetail(publicationId);
  return useMutation({
    mutationFn: ({ id, ...changes }: Partial<QuoteDraft> & { id: string; position?: number }) =>
      publicationsApi.updateQuote(id, changes),
    onSettled: invalidate,
    onError: notifyError,
  });
}

export function useRemoveQuote(publicationId: string) {
  const invalidate = useInvalidateDetail(publicationId);
  return useMutation({
    mutationFn: (id: string) => publicationsApi.removeQuote(id),
    onSuccess: invalidate,
    onError: notifyError,
  });
}

/** Перечитать текст и версии: после вычитки и возврата версии текст меняется на сервере */
function useInvalidateText(id: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: publicationKeys.detail(id) }),
      queryClient.invalidateQueries({ queryKey: publicationKeys.versions(id) }),
      queryClient.invalidateQueries({ queryKey: [...publicationKeys.all, "list"] }),
    ]);
}

export function useSaveVersion(id: string) {
  const invalidate = useInvalidateText(id);
  return useMutation({
    mutationFn: () => publicationsApi.saveVersion(id),
    onSuccess: async () => {
      toast.success("Версия сохранена");
      await invalidate();
    },
    onError: notifyError,
  });
}

export function useRestoreVersion(id: string) {
  const invalidate = useInvalidateText(id);
  return useMutation({
    mutationFn: (versionId: string) => publicationsApi.restoreVersion(versionId),
    onSuccess: invalidate,
    onError: notifyError,
  });
}

export function useRequestReview(id: string) {
  const queryClient = useQueryClient();
  const invalidateText = useInvalidateText(id);
  return useMutation({
    mutationFn: ({ provider, kind }: { provider: AIProvider; kind: ReviewKind }) =>
      publicationsApi.review(id, provider, kind),
    onSuccess: async (review) => {
      await queryClient.invalidateQueries({ queryKey: publicationKeys.reviews(id) });
      if (review.kind === "proofreading") {
        await invalidateText();
      }
    },
    onError: notifyError,
  });
}
