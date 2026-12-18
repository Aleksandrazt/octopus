import { hashKey, useQuery, type QueryKey } from "@tanstack/react-query";
import { toast } from "sonner";

import { several, useSectionMutation } from "@/api/mutations";
import { useCursorList } from "@/api/useCursorList";
import { errorText } from "@/lib/errors";

import {
  museumApi,
  type ExhibitChanges,
  type HallDraft,
  type WorkDraft,
  type WorkFilter,
} from "./api";

const museumKeys = {
  all: ["museum"] as const,
  works: (filter: WorkFilter) => [...museumKeys.all, "works", filter] as const,
  work: (id: string) => [...museumKeys.all, "work", id] as const,
  overview: () => [...museumKeys.all, "overview"] as const,
  halls: () => [...museumKeys.all, "halls"] as const,
  hall: (id: string) => [...museumKeys.all, "hall", id] as const,
  // Работа дня — вне museumKeys.all: обычные правки её не сбрасывают, иначе она сменится
  // посреди дня, когда новая работа сдвинет выбор на сервере
  allDaily: ["museum-daily"] as const,
  daily: (day: string) => [...museumKeys.allDaily, day] as const,
};

/** Работы с подгрузкой следующих страниц: недавно добавленные первыми */
export function useWorks(filter: WorkFilter) {
  const list = useCursorList(museumKeys.works(filter), (cursor, signal) =>
    museumApi.works(filter, cursor, signal),
  );
  return { ...list, works: list.items };
}

export function useWork(id: string) {
  return useQuery({
    queryKey: museumKeys.work(id),
    queryFn: ({ signal }) => museumApi.get(id, signal),
  });
}

export function useOverview() {
  return useQuery({
    queryKey: museumKeys.overview(),
    queryFn: ({ signal }) => museumApi.overview(signal),
  });
}

export function useHalls() {
  return useQuery({
    queryKey: museumKeys.halls(),
    queryFn: ({ signal }) => museumApi.halls(signal),
  });
}

export function useHall(id: string) {
  return useQuery({
    queryKey: museumKeys.hall(id),
    queryFn: ({ signal }) => museumApi.hall(id, signal),
  });
}

/** Работа дня; enabled выключает запрос, когда музей не подключён */
export function useDailyWork(day: string, enabled: boolean) {
  return useQuery({
    queryKey: museumKeys.daily(day),
    queryFn: ({ signal }) => museumApi.daily(day, signal),
    enabled,
    // Работа дня меняется только с датой: перечитывать её при каждом фокусе незачем
    staleTime: Infinity,
  });
}

/** Другая случайная работа для «Работы дня»: без кэша, каждый щелчок — новая */
export function useAnotherWork() {
  return useSectionMutation((exclude: string) => museumApi.random(exclude));
}

/**
 * После удаления перечитать музей, кроме удалённой записи: её страница ещё открыта до
 * перехода к списку, и повторный запрос получил бы 404. Запись только помечается устаревшей
 */
function refreshWithout(gone: QueryKey, ...also: ReadonlyArray<QueryKey>) {
  const goneHash = hashKey(gone);
  return several(
    { queryKey: museumKeys.all, predicate: (query) => query.queryHash !== goneHash },
    { queryKey: gone, refetchType: "none" },
    ...also,
  );
}

/**
 * Мутация музея: правка меняет списки, обзор и залы, поэтому после успеха они
 * перечитываются, кроме работы дня; ошибка показывается уведомлением
 */
function useMuseumMutation<T, R>(mutationFn: (variables: T) => Promise<R>) {
  return useSectionMutation(mutationFn, { invalidate: museumKeys.all });
}

interface NewWork {
  readonly draft: WorkDraft;
  readonly files: ReadonlyArray<File>;
}

/**
 * Создать работу и загрузить изображения по порядку: первое станет обложкой.
 * Если файл не принят, работа остаётся, а ошибка видна в уведомлении
 */
export function useCreateWork() {
  return useMuseumMutation(async ({ draft, files }: NewWork) => {
    const id = await museumApi.create(draft);
    await uploadEach(id, files);
    return id;
  });
}

/**
 * Загрузить изображения по порядку. Отклонённый файл не прерывает остальные: работа уже
 * сохранена, и повторное сохранение создало бы её второй раз
 */
async function uploadEach(workId: string, files: ReadonlyArray<File>) {
  for (const file of files) {
    try {
      await museumApi.addImage(workId, file);
    } catch (error) {
      toast.error(`${file.name}: ${errorText(error, "изображение не загрузилось")}`);
    }
  }
}

export function useUpdateWork(id: string) {
  return useMuseumMutation((draft: WorkDraft) => museumApi.update(id, draft));
}

/** Удалённая работа могла быть работой дня: её перечитываем вместе с остальным */
export function useDeleteWork() {
  return useSectionMutation((id: string) => museumApi.remove(id), {
    invalidate: (id) => refreshWithout(museumKeys.work(id), museumKeys.allDaily),
  });
}

export function useAddImages(workId: string) {
  return useMuseumMutation((files: ReadonlyArray<File>) => uploadEach(workId, files));
}

export function useMakeCover() {
  return useMuseumMutation((imageId: string) => museumApi.updateImage(imageId, { position: 0 }));
}

export function useDeleteImage() {
  return useMuseumMutation((imageId: string) => museumApi.removeImage(imageId));
}

export function useCreateHall() {
  return useMuseumMutation((draft: HallDraft) => museumApi.createHall(draft));
}

export function useUpdateHall(id: string) {
  return useMuseumMutation((draft: HallDraft) => museumApi.updateHall(id, draft));
}

export function useDeleteHall() {
  return useSectionMutation((id: string) => museumApi.removeHall(id), {
    invalidate: (id) => refreshWithout(museumKeys.hall(id)),
  });
}

export function useHang() {
  return useMuseumMutation(({ hallId, workId }: { hallId: string; workId: string }) =>
    museumApi.hang(hallId, workId),
  );
}

export function useUnhang() {
  return useMuseumMutation(({ hallId, workId }: { hallId: string; workId: string }) =>
    museumApi.unhang(hallId, workId),
  );
}

export function useUpdateExhibit(hallId: string) {
  return useMuseumMutation(({ workId, changes }: { workId: string; changes: ExhibitChanges }) =>
    museumApi.updateExhibit(hallId, workId, changes),
  );
}
