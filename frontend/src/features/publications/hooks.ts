import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "sonner";

import { several, useSectionMutation } from "@/api/mutations";
import { useCursorList } from "@/api/useCursorList";

import {
  publicationsApi,
  type Illustration,
  type PublicationChanges,
  type PublicationFilter,
  type PublicationKind,
  type PublishRequest,
  type QuoteDraft,
} from "./api";

export const publicationKeys = {
  all: ["publications"] as const,
  /** Списки публикаций всех вкладок */
  lists: () => [...publicationKeys.all, "list"] as const,
  list: (filter: PublicationFilter) => [...publicationKeys.lists(), filter] as const,
  detail: (id: string) => [...publicationKeys.all, "detail", id] as const,
  versions: (id: string) => [...publicationKeys.all, "versions", id] as const,
  features: () => [...publicationKeys.all, "features"] as const,
  tags: () => [...publicationKeys.all, "tags"] as const,
  sourceTypes: () => [...publicationKeys.all, "source-types"] as const,
};

export function usePublicationList(filter: PublicationFilter) {
  const list = useCursorList(publicationKeys.list(filter), (cursor, signal) =>
    publicationsApi.list(filter, cursor, signal),
  );
  return { ...list, publications: list.items };
}

/** Теги публикаций, частые первыми: для отбора в списке и подсказок при вводе */
export function usePublicationTags() {
  return useQuery({
    queryKey: publicationKeys.tags(),
    queryFn: ({ signal }) => publicationsApi.tags(signal),
  });
}

/** Типы источников, которые есть у публикаций */
export function useSourceTypes() {
  return useQuery({
    queryKey: publicationKeys.sourceTypes(),
    queryFn: ({ signal }) => publicationsApi.sourceTypes(signal),
  });
}

/** Перечитать списки и типы источников, после того как другой раздел сверил их на сервере */
export function useRefreshSourceTypes() {
  const queryClient = useQueryClient();
  return useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: publicationKeys.lists() }),
      queryClient.invalidateQueries({ queryKey: publicationKeys.sourceTypes() }),
    ]);
  }, [queryClient]);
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

/** Подключён ли дневник к публикациям; пока ответа нет, кнопки дневника не показываются */
export function usePublicationsDiaryConnected(): boolean {
  const query = useQuery({
    queryKey: publicationKeys.features(),
    queryFn: ({ signal }) => publicationsApi.features(signal),
    staleTime: Infinity,
  });
  return query.data?.diary ?? false;
}

export function useCreatePublication() {
  return useSectionMutation(
    (kind: PublicationKind) => publicationsApi.create({ title: null, text: "", kind }),
    { invalidate: publicationKeys.all },
  );
}

/** Поля, после правки которых открытая публикация перечитывается целиком */
function changesDetail(changes: PublicationChanges): boolean {
  return (
    changes.status !== undefined ||
    changes.kind !== undefined ||
    changes.postUrl !== undefined ||
    changes.tags !== undefined
  );
}

/**
 * Правка заголовка, текста или статуса. Перечитываем только списки: текст в открытом
 * редакторе главнее ответа сервера, иначе автосохранение сбивало бы курсор
 */
export function useUpdatePublication(id: string) {
  return useSectionMutation((changes: PublicationChanges) => publicationsApi.update(id, changes), {
    invalidate: (changes) =>
      changesDetail(changes)
        ? several(publicationKeys.detail(id), publicationKeys.lists(), publicationKeys.tags())
        : publicationKeys.lists(),
  });
}

export function useDeletePublication() {
  return useSectionMutation((id: string) => publicationsApi.remove(id), {
    invalidate: publicationKeys.all,
    success: "Удалено",
  });
}

export function usePublish(id: string) {
  return useSectionMutation((request: PublishRequest) => publicationsApi.publish(id, request), {
    invalidate: publicationKeys.all,
    onSuccess: ({ diaryEntryId, diaryError }) => {
      if (diaryError) {
        toast.warning(`Пост отмечен выложенным, но запись в дневник не добавлена: ${diaryError}`);
      } else {
        toast.success(diaryEntryId ? "Выложено, запись добавлена в дневник" : "Выложено");
      }
    },
  });
}

export function useAddToDiary(id: string) {
  return useSectionMutation(() => publicationsApi.addToDiary(id), {
    invalidate: publicationKeys.all,
    success: "Запись добавлена в дневник",
  });
}

/** Публикация со всем, что к ней прикреплено, и списки */
const detailRefresh = (id: string) => several(publicationKeys.detail(id), publicationKeys.lists());

export function useAddIllustrations(publicationId: string) {
  return useSectionMutation(
    async (files: ReadonlyArray<File>) => {
      for (const file of files) {
        await publicationsApi.addIllustration(publicationId, file);
      }
    },
    { invalidate: detailRefresh(publicationId), refreshOnError: true },
  );
}

export function useUpdateIllustration(publicationId: string) {
  return useSectionMutation(
    ({ id, ...changes }: { id: string; position?: number; caption?: string | null }) =>
      publicationsApi.updateIllustration(id, changes),
    { invalidate: detailRefresh(publicationId), refreshOnError: true },
  );
}

/** Поменять две картинки местами: сервис хранит позицию у каждой отдельно */
export function useSwapIllustrations(publicationId: string) {
  return useSectionMutation(
    async ([first, second]: readonly [Illustration, Illustration]) => {
      await publicationsApi.updateIllustration(first.id, { position: second.position });
      await publicationsApi.updateIllustration(second.id, { position: first.position });
    },
    { invalidate: detailRefresh(publicationId), refreshOnError: true },
  );
}

export function useRemoveIllustration(publicationId: string) {
  return useSectionMutation((id: string) => publicationsApi.removeIllustration(id), {
    invalidate: detailRefresh(publicationId),
  });
}

export function useAddQuote(publicationId: string) {
  return useSectionMutation((quote: QuoteDraft) => publicationsApi.addQuote(publicationId, quote), {
    invalidate: detailRefresh(publicationId),
  });
}

export function useUpdateQuote(publicationId: string) {
  return useSectionMutation(
    ({ id, ...changes }: Partial<QuoteDraft> & { id: string; position?: number }) =>
      publicationsApi.updateQuote(id, changes),
    { invalidate: detailRefresh(publicationId), refreshOnError: true },
  );
}

export function useRemoveQuote(publicationId: string) {
  return useSectionMutation((id: string) => publicationsApi.removeQuote(id), {
    invalidate: detailRefresh(publicationId),
  });
}

/** Текст, версии и списки: после возврата версии текст меняется на сервере */
const textRefresh = (id: string) =>
  several(publicationKeys.detail(id), publicationKeys.versions(id), publicationKeys.lists());

export function useSaveVersion(id: string) {
  return useSectionMutation(() => publicationsApi.saveVersion(id), {
    invalidate: textRefresh(id),
    success: "Версия сохранена",
  });
}

export function useRestoreVersion(id: string) {
  return useSectionMutation((versionId: string) => publicationsApi.restoreVersion(versionId), {
    invalidate: textRefresh(id),
  });
}
