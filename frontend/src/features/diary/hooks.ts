import { type Query, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useSectionMutation } from "@/api/mutations";
import { planInbox, planKeys } from "@/api/planner";
import { formatShortDay, parseIsoDate, shiftDay, toIsoDate } from "@/lib/dates";
import { errorText } from "@/lib/errors";

import {
  diaryApi,
  type Entry,
  type EntryDraft,
  type NewPhoto,
  type PhotoChanges,
  type Template,
  type TemplateDraft,
} from "./api";
import { describeUploaded, kindOf, type MediaKind } from "./media";

/** Сколько случайных воспоминаний показывать в подборке */
const RANDOM_MEMORIES = 6;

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
const DIARY_CHANGED = {
  queryKey: diaryKeys.all,
  predicate: (query: Query) => query.queryKey[1] !== "random",
};

/** Перечитать дневник после правки, которую сделал другой раздел */
export function useRefreshDiary(): () => Promise<void> {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries(DIARY_CHANGED);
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
    const followUp = followUpOf(templates, templateId);
    const day = nextDay(date);
    if (!template || !followUp || !day) {
      return;
    }
    try {
      const { created } = await planInbox.add({
        day,
        title: `Заполнить «${followUp.name}»`,
        notes: `После записи «${template.name}» за ${formatShortDay(date)}`,
        source: "diary",
        sourceRef: followUp.id,
      });
      // Вторая запись за день не ставит второе напоминание — и не сообщает о нём снова
      if (created) {
        toast.success(`Напоминание «${followUp.name}» добавлено в план на ${formatShortDay(day)}`);
      }
      await queryClient.invalidateQueries({ queryKey: planKeys.day(day) });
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
  const scheduleFollowUp = useScheduleFollowUp();
  return useSectionMutation(
    async ({ draft, photos = [] }: NewEntry) => {
      const id = await diaryApi.create({ ...draft, date });
      const uploads = photos.length ? await uploadAll(id, photos) : null;
      // Запись из одних файлов, которые уже есть в этом дне, осталась бы пустой
      const removed =
        uploads !== null &&
        !uploads.added.length &&
        !draft.title &&
        !draft.text &&
        !Object.keys(draft.values).length;
      if (removed) {
        await diaryApi.remove(id);
      } else {
        // Сохранение записи не ждёт планировщик: сбой напоминания показывается отдельно
        void scheduleFollowUp(date, draft.templateId);
      }
      return { id: removed ? null : id, uploads };
    },
    {
      invalidate: DIARY_CHANGED,
      success: (_, { uploads }) => (uploads ? null : "Запись сохранена"),
      onSuccess: ({ uploads }) => {
        if (uploads) {
          reportUploads(uploads);
        }
      },
    },
  );
}

export function useUpdateEntry(id: string) {
  return useSectionMutation((draft: EntryDraft) => diaryApi.update(id, draft), {
    invalidate: DIARY_CHANGED,
    success: "Запись сохранена",
  });
}

/** Тип записи, который шаблон напоминает заполнить на следующий день */
function followUpOf(
  templates: ReadonlyArray<Template>,
  templateId: string | null,
): Template | undefined {
  const template = templates.find(({ id }) => id === templateId);
  return templates.find(({ id }) => id === template?.followUpTemplateId);
}

/**
 * Снять напоминание следующего дня, которое поставила удалённая запись. Если в её дне
 * осталась другая запись с тем же напоминанием, оно ещё нужно и остаётся в плане
 */
function useWithdrawFollowUp() {
  const queryClient = useQueryClient();
  return async (entry: Entry) => {
    const templates = queryClient.getQueryData<Template[]>(diaryKeys.templates()) ?? [];
    const followUp = followUpOf(templates, entry.templateId);
    const day = nextDay(entry.date);
    if (!followUp || !day) {
      return;
    }
    try {
      const rest = await diaryApi.day(entry.date);
      const stillNeeded = rest.some(
        (other) =>
          other.id !== entry.id && followUpOf(templates, other.templateId)?.id === followUp.id,
      );
      if (stillNeeded) {
        return;
      }
      const withdrawn = await planInbox.withdraw({ day, source: "diary", sourceRef: followUp.id });
      if (withdrawn) {
        toast.info(`Напоминание «${followUp.name}» убрано из плана на ${formatShortDay(day)}`);
      }
      await queryClient.invalidateQueries({ queryKey: planKeys.day(day) });
    } catch (error) {
      // Запись уже удалена: сбой планировщика не должен выглядеть как ошибка удаления
      toast.error(
        `Запись удалена, но напоминание осталось в плане: ${errorText(error, "планировщик недоступен")}`,
      );
    }
  };
}

/** Удалить запись вместе с напоминанием, которое она поставила в план следующего дня */
export function useDeleteEntry() {
  const withdrawFollowUp = useWithdrawFollowUp();
  return useSectionMutation(
    async (entry: Entry) => {
      await diaryApi.remove(entry.id);
      // Удаление записи не ждёт планировщик: сбой показывается отдельно
      void withdrawFollowUp(entry);
    },
    {
      invalidate: DIARY_CHANGED,
      success: "Запись удалена",
    },
  );
}

interface NewEntry {
  readonly draft: EntryDraft;
  readonly photos?: ReadonlyArray<NewPhoto>;
}

/** Итог создания записи: её UUID, если запись осталась, и что стало с файлами */
export interface CreatedEntry {
  /** null — запись из одних повторных файлов удалена сразу после создания */
  readonly id: string | null;
  readonly uploads: Uploads | null;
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
  return useSectionMutation((photos: ReadonlyArray<NewPhoto>) => uploadAll(entryId, photos), {
    invalidate: DIARY_CHANGED,
    onSuccess: reportUploads,
  });
}

export function useUpdatePhoto(id: string) {
  return useSectionMutation((changes: PhotoChanges) => diaryApi.updatePhoto(id, changes), {
    invalidate: DIARY_CHANGED,
  });
}

/** Обложка записи — первое фото: выбранное переезжает в начало */
export function useMakePhotoCover() {
  return useSectionMutation((id: string) => diaryApi.updatePhoto(id, { position: 0 }), {
    invalidate: DIARY_CHANGED,
  });
}

/** Обложка дня в календаре: выбранное фото любой записи дня */
export function useMakeDayCover() {
  return useSectionMutation((id: string) => diaryApi.makeDayCover(id), {
    invalidate: DIARY_CHANGED,
    success: "Обложка дня выбрана",
  });
}

export function useDeletePhoto() {
  return useSectionMutation((id: string) => diaryApi.deletePhoto(id), {
    invalidate: DIARY_CHANGED,
    success: "Фото удалено",
  });
}

/** Новый шаблон; ответ — его UUID, чтобы сразу открыть прогресс по нему */
export function useCreateTemplate() {
  return useSectionMutation((draft: TemplateDraft) => diaryApi.createTemplate(draft), {
    invalidate: DIARY_CHANGED,
    success: "Шаблон создан",
  });
}

export function useUpdateTemplate(id: string) {
  return useSectionMutation((draft: TemplateDraft) => diaryApi.updateTemplate(id, draft), {
    invalidate: DIARY_CHANGED,
    success: "Шаблон сохранён",
  });
}

export function useDeleteTemplate() {
  return useSectionMutation((id: string) => diaryApi.deleteTemplate(id), {
    invalidate: DIARY_CHANGED,
    success: "Шаблон удалён",
  });
}
