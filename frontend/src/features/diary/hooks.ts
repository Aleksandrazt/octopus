import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { plannerApi } from "@/features/planner/api";
import { plannerKeys } from "@/features/planner/hooks";
import { errorText } from "@/lib/errors";

import {
  diaryApi,
  type EntryDraft,
  type NewPhoto,
  type PhotoChanges,
  type Template,
  type TemplateDraft,
} from "./api";
import { formatShortDay, parseIsoDate, shiftDay, toIsoDate } from "./dates";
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
  templates: () => [...diaryKeys.all, "templates"] as const,
  templateEntries: (id: string) => [...diaryKeys.all, "template-entries", id] as const,
  quotes: (ids: ReadonlyArray<string>) => [...diaryKeys.all, "quotes", ...ids] as const,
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

export function useTemplates() {
  return useQuery({
    queryKey: diaryKeys.templates(),
    queryFn: ({ signal }) => diaryApi.templates(signal),
  });
}

export function useTemplateEntries(templateId: string | undefined) {
  return useQuery({
    queryKey: diaryKeys.templateEntries(templateId ?? ""),
    queryFn: ({ signal }) => diaryApi.templateEntries(templateId ?? "", signal),
    enabled: Boolean(templateId),
  });
}

/** Все цитаты: записи шаблонов с видом «цитата» вместе с их шаблоном */
export function useQuotes() {
  const { data: templates = [] } = useTemplates();
  const quoteTemplates = templates.filter(({ display }) => display === "quote");
  return useQuery({
    queryKey: diaryKeys.quotes(quoteTemplates.map(({ id }) => id)),
    queryFn: async ({ signal }) => {
      const lists = await Promise.all(
        quoteTemplates.map(async (template) => ({
          template,
          entries: await diaryApi.templateEntries(template.id, signal),
        })),
      );
      return lists.flatMap(({ template, entries }) =>
        entries.map((entry) => ({ template, entry })),
      );
    },
    enabled: quoteTemplates.length > 0,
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

/** День после даты записи в формате YYYY-MM-DD */
function nextDay(date: string): string | null {
  const day = parseIsoDate(date);
  return day ? toIsoDate(shiftDay(day, 1)) : null;
}

/**
 * Напоминание в планировщике на следующий день: заполнить запись типа, который указан
 * у шаблона, например крепатуру после тренировки. Ссылка дела — этот тип записи:
 * по ней планировщик открывает его черновик и не ставит второе напоминание в тот же день
 */
function useScheduleFollowUp() {
  const queryClient = useQueryClient();
  return async (date: string, templateId: string | null) => {
    const templates = queryClient.getQueryData<Template[]>(diaryKeys.templates()) ?? [];
    const template = templates.find(({ id }) => id === templateId);
    const followUp = templates.find(({ id }) => id === template?.followUpTemplateId);
    const day = nextDay(date);
    if (!template || !followUp || !day) {
      return;
    }
    try {
      const { created } = await plannerApi.createItem({
        day,
        title: `Заполнить «${followUp.name}»`,
        notes: `После записи «${template.name}» за ${formatShortDay(date)}`,
        startTime: null,
        endTime: null,
        source: "diary",
        sourceRef: followUp.id,
      });
      // Вторая запись за день не ставит второе напоминание — и не сообщает о нём снова
      if (created) {
        toast.success(`Напоминание «${followUp.name}» добавлено в план на ${formatShortDay(day)}`);
      }
      await queryClient.invalidateQueries({ queryKey: plannerKeys.day(day) });
    } catch (error) {
      // Запись уже сохранена: сбой планировщика не должен выглядеть как ошибка записи
      toast.error(
        `Запись сохранена, но напоминание не добавлено: ${errorText(error, "планировщик недоступен")}`,
      );
    }
  };
}

/** Новая запись из черновика: сохраняется вместе с выбранными файлами, пустой не бывает */
export function useCreateEntry(date: string) {
  const invalidate = useInvalidateDiary();
  const scheduleFollowUp = useScheduleFollowUp();
  return useMutation({
    mutationFn: async ({ draft, photos = [] }: NewEntry) => {
      const id = await diaryApi.create(date, draft);
      const uploads = photos.length ? await uploadAll(id, photos) : null;
      // Запись из одних файлов, которые уже есть в этом дне, осталась бы пустой
      const removed =
        uploads !== null &&
        !uploads.added.length &&
        !draft.title &&
        !draft.text &&
        !Object.keys(draft.values).length;
      if (removed) {
        await diaryApi.remove([id]);
      } else {
        // Сохранение записи не ждёт планировщик: сбой напоминания показывается отдельно
        void scheduleFollowUp(date, draft.templateId);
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

/** Новый шаблон; onSuccess получает его UUID, чтобы сразу открыть прогресс по нему */
export function useCreateTemplate() {
  const invalidate = useInvalidateDiary();
  return useMutation({
    mutationFn: (draft: TemplateDraft) => diaryApi.createTemplate(draft),
    onSuccess: async () => {
      toast.success("Шаблон создан");
      await invalidate();
    },
    onError: notifyError,
  });
}

export function useUpdateTemplate(id: string) {
  const invalidate = useInvalidateDiary();
  return useMutation({
    mutationFn: (draft: TemplateDraft) => diaryApi.updateTemplate(id, draft),
    onSuccess: async () => {
      toast.success("Шаблон сохранён");
      await invalidate();
    },
    onError: notifyError,
  });
}

export function useDeleteTemplate() {
  const invalidate = useInvalidateDiary();
  return useMutation({
    mutationFn: (id: string) => diaryApi.deleteTemplate(id),
    onSuccess: async () => {
      toast.success("Шаблон удалён");
      await invalidate();
    },
    onError: notifyError,
  });
}
