import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { errorText } from "@/lib/errors";

import { diaryApi, type EntryDraft, type NewPhoto, type PhotoChanges } from "./api";
import { describeUploaded, kindOf, type MediaKind } from "./media";

/** Сколько случайных воспоминаний показывать в подборке */
export const RANDOM_MEMORIES = 6;

export const diaryKeys = {
  all: ["diary"] as const,
  calendar: (year: number, month: number) => [...diaryKeys.all, "calendar", year, month] as const,
  day: (date: string) => [...diaryKeys.all, "day", date] as const,
  onThisDay: (on: string) => [...diaryKeys.all, "on-this-day", on] as const,
  random: () => [...diaryKeys.all, "random"] as const,
  tags: () => [...diaryKeys.all, "tags"] as const,
  photos: (tag: string) => [...diaryKeys.all, "photos", tag] as const,
};

export function useCalendar(year: number, month: number) {
  return useQuery({
    queryKey: diaryKeys.calendar(year, month),
    queryFn: ({ signal }) => diaryApi.calendar(year, month, signal),
  });
}

export function useDay(date: string) {
  return useQuery({
    queryKey: diaryKeys.day(date),
    queryFn: ({ signal }) => diaryApi.day(date, signal),
  });
}

export function useOnThisDay(on: string) {
  return useQuery({
    queryKey: diaryKeys.onThisDay(on),
    queryFn: ({ signal }) => diaryApi.onThisDay(on, signal),
  });
}

/** Подборка не меняется сама по себе: новую выдаёт только кнопка «Перемешать» */
export function useRandomMemories() {
  return useQuery({
    queryKey: diaryKeys.random(),
    queryFn: ({ signal }) => diaryApi.randomMemories(RANDOM_MEMORIES, signal),
    staleTime: Infinity,
  });
}

export function useTags() {
  return useQuery({ queryKey: diaryKeys.tags(), queryFn: ({ signal }) => diaryApi.tags(signal) });
}

export function usePhotosWithTag(tag: string | undefined) {
  return useQuery({
    queryKey: diaryKeys.photos(tag ?? ""),
    queryFn: ({ signal }) => diaryApi.photosWithTag(tag ?? "", signal),
    enabled: Boolean(tag),
  });
}

/**
 * Любая правка дня меняет календарь, воспоминания и теги, поэтому перечитываем весь раздел.
 * Случайную подборку не трогаем, чтобы она не перемешивалась после каждой правки
 */
function useInvalidateDiary() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: diaryKeys.all,
      predicate: (query) => query.queryKey[1] !== "random",
    });
}

function notifyError(error: Error) {
  toast.error(error.message);
}

/** Новая запись из черновика: сохраняется вместе с выбранными файлами, пустой не бывает */
export function useCreateEntry(date: string) {
  const invalidate = useInvalidateDiary();
  return useMutation({
    mutationFn: async ({ draft, photos = [] }: NewEntry) => {
      const id = await diaryApi.create(date, draft);
      if (!photos.length) {
        return null;
      }
      const uploads = await uploadAll(id, photos);
      // Запись из одних файлов, которые уже есть в этом дне, осталась бы пустой
      if (!uploads.added.length && !draft.title && !draft.text) {
        await diaryApi.remove([id]);
      }
      return uploads;
    },
    onSuccess: async (uploads) => {
      if (uploads) {
        reportUploads(uploads);
      } else {
        toast.success("Запись сохранена");
      }
      await invalidate();
    },
    onError: notifyError,
  });
}

export function useUpdateEntry(id: string) {
  const invalidate = useInvalidateDiary();
  return useMutation({
    mutationFn: (draft: EntryDraft) => diaryApi.update(id, draft),
    onSuccess: async () => {
      toast.success("Запись сохранена");
      await invalidate();
    },
    onError: notifyError,
  });
}

export function useDeleteEntry() {
  const invalidate = useInvalidateDiary();
  return useMutation({
    mutationFn: (id: string) => diaryApi.remove([id]),
    onSuccess: async () => {
      toast.success("Запись удалена");
      await invalidate();
    },
    onError: notifyError,
  });
}

interface NewEntry {
  readonly draft: EntryDraft;
  readonly photos?: ReadonlyArray<NewPhoto>;
}

interface Uploads {
  readonly added: MediaKind[];
  /** Файлы, которые уже есть в этом дне: сервис не сохраняет их второй раз */
  readonly duplicates: MediaKind[];
  readonly failed: unknown[];
}

/**
 * Загрузить файлы по одному: они встают в порядке выбора, большие видео не делят канал,
 * а ошибка одного файла не отменяет остальные
 */
async function uploadAll(entryId: string, photos: ReadonlyArray<NewPhoto>): Promise<Uploads> {
  const added: MediaKind[] = [];
  const duplicates: MediaKind[] = [];
  const failed: unknown[] = [];
  for (const photo of photos) {
    try {
      const { duplicate } = await diaryApi.addPhoto(entryId, photo);
      (duplicate ? duplicates : added).push(kindOf(photo.file.type));
    } catch (error) {
      failed.push(error);
    }
  }
  return { added, duplicates, failed };
}

function reportUploads({ added, duplicates, failed }: Uploads) {
  if (added.length) {
    toast.success(`Добавлено: ${describeUploaded(added)}`);
  }
  if (duplicates.length) {
    toast.info(`Уже есть в этом дне: ${describeUploaded(duplicates)}`);
  }
  failed.forEach((reason) => toast.error(errorText(reason, "Не удалось загрузить файл")));
}

export function useAddPhotos(entryId: string) {
  const invalidate = useInvalidateDiary();
  return useMutation({
    mutationFn: (photos: ReadonlyArray<NewPhoto>) => uploadAll(entryId, photos),
    onSuccess: async (uploads) => {
      reportUploads(uploads);
      await invalidate();
    },
    onError: notifyError,
  });
}

export function useUpdatePhoto(id: string) {
  const invalidate = useInvalidateDiary();
  return useMutation({
    mutationFn: (changes: PhotoChanges) => diaryApi.updatePhoto(id, changes),
    onSuccess: invalidate,
    onError: notifyError,
  });
}

export function useDeletePhoto() {
  const invalidate = useInvalidateDiary();
  return useMutation({
    mutationFn: (id: string) => diaryApi.deletePhoto(id),
    onSuccess: async () => {
      toast.success("Фото удалено");
      await invalidate();
    },
    onError: notifyError,
  });
}
