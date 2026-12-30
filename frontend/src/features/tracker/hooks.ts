import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import type { CursorPage } from "@/api/common";
import { useSectionMutation } from "@/api/mutations";
import { useCursorList } from "@/api/useCursorList";
import { errorText } from "@/lib/errors";

import {
  trackerApi,
  type AddedMaterials,
  type ChosenMaterials,
  type ItemDraft,
  type ItemFilter,
  type TrackedItem,
  type ItemSort,
  type MediaChanges,
  type QuoteDraft,
  type SyncTarget,
  type TitleKind,
  type TrackedMedia,
  type TrackedPass,
} from "./api";
import { loadLinkedItem } from "./linkedItems";
import { byFileName } from "./media";

/** Как часто перечитывать список, пока видео готовится к просмотру */
const PREPARING_REFRESH_MS = 3000;

function isPreparing(item: TrackedItem): boolean {
  return item.media.some((media) => media.playback === "preparing");
}

function hasPreparing(pages: ReadonlyArray<CursorPage<TrackedItem>> | undefined): boolean {
  return Boolean(pages?.some((page) => page.items.some(isPreparing)));
}

/** Сколько знаков названия нужно, чтобы искать уже добавленные одноимённые позиции */
const SIMILAR_MIN_LENGTH = 2;
const SIMILAR_SORT: ItemSort = { field: "created_at", direction: "desc" };

const trackerKeys = {
  all: ["tracker"] as const,
  list: (filter: ItemFilter, sort: ItemSort) => [...trackerKeys.all, "list", filter, sort] as const,
  item: (id: string) => [...trackerKeys.all, "item", id] as const,
  linked: (id: string) => [...trackerKeys.all, "linked", id] as const,
  similar: (kinds: ReadonlyArray<TitleKind>, title: string) =>
    [...trackerKeys.all, "similar", kinds, title] as const,
  top: (kinds: ReadonlyArray<TitleKind>) => [...trackerKeys.all, "top", kinds] as const,
  creators: (kinds: ReadonlyArray<TitleKind>) => [...trackerKeys.all, "creators", kinds] as const,
  features: () => [...trackerKeys.all, "features"] as const,
};

function useFeatures() {
  return useQuery({
    queryKey: trackerKeys.features(),
    queryFn: ({ signal }) => trackerApi.features(signal),
    staleTime: Infinity,
  });
}

/** Подключён ли дневник; пока ответа нет, кнопки дневника не показываются */
export function useDiaryConnected(): boolean {
  return useFeatures().data?.diary ?? false;
}

/** Подключены ли публикации; пока ответа нет, кнопки заготовки поста не показываются */
export function usePublicationsConnected(): boolean {
  return useFeatures().data?.publications ?? false;
}

/** Позиции вкладки с подгрузкой следующих страниц по курсору */
export function useItemList(filter: ItemFilter, sort: ItemSort) {
  return useCursorList(
    trackerKeys.list(filter, sort),
    (cursor, signal) => trackerApi.list(filter, sort, cursor, signal),
    // Пока видео перепаковывается, список перечитывается: кнопка просмотра появится сама
    { refetchEvery: (pages) => (hasPreparing(pages) ? PREPARING_REFRESH_MS : false) },
  );
}

/** Одна позиция: открытая в окне или по ссылке из другого раздела, например из публикации */
export function useItem(id: string) {
  return useQuery({
    queryKey: trackerKeys.item(id),
    queryFn: ({ signal }) => trackerApi.get(id, signal),
    refetchInterval: ({ state }) =>
      state.data && isPreparing(state.data) ? PREPARING_REFRESH_MS : false,
  });
}

/** Позиция для ссылки из другого раздела; null — её уже нет. Соседние ссылки идут одним запросом */
export function useLinkedItem(id: string) {
  return useQuery({ queryKey: trackerKeys.linked(id), queryFn: () => loadLinkedItem(id) });
}

/**
 * Запоминает позицию из списка как открытую: окно сразу показывает то же, что карточка,
 * а не старый ответ, оставшийся в кэше
 */
export function useRememberItem() {
  const queryClient = useQueryClient();
  return (item: TrackedItem) => queryClient.setQueryData(trackerKeys.item(item.id), item);
}

/** Позиции вкладки во всех статусах, в названии или авторе которых есть набранный текст */
export function useSimilarItems(kinds: ReadonlyArray<TitleKind>, title: string) {
  const search = title.trim();
  return useQuery({
    queryKey: trackerKeys.similar(kinds, search),
    queryFn: async ({ signal }) =>
      (await trackerApi.list({ kinds, search }, SIMILAR_SORT, undefined, signal)).items,
    enabled: search.length >= SIMILAR_MIN_LENGTH,
  });
}

/** Авторы для подсказок; без ответа сервиса поле просто остаётся без подсказок */
export function useCreators(kinds: ReadonlyArray<TitleKind>) {
  return useQuery({
    queryKey: trackerKeys.creators(kinds),
    queryFn: ({ signal }) => trackerApi.creators(kinds, signal),
  });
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

export function useCreateItem() {
  return useSectionMutation((draft: ItemDraft) => trackerApi.create(draft), {
    invalidate: trackerKeys.all,
    silent: true,
  });
}

export function useUpdateItem(id: string) {
  return useSectionMutation((changes: Partial<ItemDraft>) => trackerApi.update(id, changes), {
    invalidate: trackerKeys.all,
  });
}

export function useDeleteItem() {
  return useSectionMutation((id: string) => trackerApi.remove(id), {
    invalidate: trackerKeys.all,
    success: "Удалено",
  });
}

export function useAddImages(itemId: string) {
  return useSectionMutation(
    async (files: ReadonlyArray<File>) => {
      let duplicates = 0;
      for (const file of files) {
        const { duplicate } = await trackerApi.addImage(itemId, file);
        duplicates += Number(duplicate);
      }
      return duplicates;
    },
    { invalidate: trackerKeys.all, refreshOnError: true, onSuccess: reportImageDuplicates },
  );
}

/** Сообщить о кадрах, которые уже были у позиции и второй раз не сохранились */
function reportImageDuplicates(duplicates: number) {
  if (duplicates) {
    toast.info(`Уже есть у этой позиции, не добавлено кадров: ${duplicates}`);
  }
}

/** Файл в очереди загрузки и доля отправленного */
export interface MediaUpload {
  readonly key: string;
  readonly name: string;
  readonly progress: number;
}

/**
 * Загрузка фильмов, серий, аудиокниг и книг по одному с ходом загрузки. Файлы уходят по
 * порядку имён: файл без номера в имени становится следующей серией или главой.
 * Для каждого нового видео с выбором дорожек вызывается onTracks: там выбирают основную дорожку и субтитры
 */
export function useMediaUploads(itemId: string, onTracks: (media: TrackedMedia) => void) {
  const invalidate = useInvalidateTracker();
  const [uploads, setUploads] = useState<MediaUpload[]>([]);
  const upload = useCallback(
    async (files: ReadonlyArray<File>) => {
      const queued = files.toSorted(byFileName).map((file, index) => ({
        file,
        key: `${Date.now()}-${index}-${file.name}`,
      }));
      setUploads((current) => [
        ...current,
        ...queued.map(({ file, key }) => ({ key, name: file.name, progress: 0 })),
      ]);
      for (const { file, key } of queued) {
        const setProgress = (progress: number) =>
          setUploads((current) =>
            current.map((entry) => (entry.key === key ? { ...entry, progress } : entry)),
          );
        try {
          const { media, duplicate } = await trackerApi.addMedia(itemId, file, setProgress);
          if (duplicate) {
            toast.info(`«${file.name}» уже прикреплён к этой позиции`);
          } else if (hasTrackChoice(media)) {
            onTracks(media);
          }
        } catch (error) {
          toast.error(`${file.name}: ${errorText(error, "не загрузился")}`);
        } finally {
          setUploads((current) => current.filter((entry) => entry.key !== key));
          await invalidate();
        }
      }
    },
    [itemId, onTracks, invalidate],
  );
  return { uploads, upload };
}

/** Есть из чего выбирать: несколько звуковых дорожек или текстовые субтитры */
export function hasTrackChoice(media: TrackedMedia): boolean {
  return media.audioTracks.length > 1 || media.subtitleTracks.some((track) => track.text);
}

export function useUpdateMedia() {
  return useSectionMutation(
    ({ id, ...changes }: MediaChanges & { readonly id: string }) =>
      trackerApi.updateMedia(id, changes),
    { invalidate: trackerKeys.all },
  );
}

/** Закладка аудиокниги: меняет прогресс позиции, поэтому перечитывается весь раздел */
export function useMarkListened() {
  return useSectionMutation((id: string) => trackerApi.markListened(id), {
    invalidate: trackerKeys.all,
  });
}

export function useRemoveMedia() {
  return useSectionMutation((id: string) => trackerApi.removeMedia(id), {
    invalidate: trackerKeys.all,
  });
}

/** Первый кадр показывается на карточке: обложкой делает перенос в начало */
export function useMakeImageCover() {
  return useSectionMutation((id: string) => trackerApi.updateImage(id, { position: 0 }), {
    invalidate: trackerKeys.all,
  });
}

export function useRemoveImage() {
  return useSectionMutation((id: string) => trackerApi.removeImage(id), {
    invalidate: trackerKeys.all,
  });
}

/**
 * Добавить, изменить, удалить цитаты позиции и записать цитату в дневник;
 * после каждого изменения список перечитывается
 */
export function useItemQuotes(itemId: string) {
  const invalidate = { invalidate: trackerKeys.all };
  const add = useSectionMutation(
    (quote: QuoteDraft) => trackerApi.addQuote(itemId, quote),
    invalidate,
  );
  const update = useSectionMutation(
    ({ id, ...changes }: QuoteDraft & { readonly id: string }) =>
      trackerApi.updateQuote(id, changes),
    invalidate,
  );
  const remove = useSectionMutation((id: string) => trackerApi.removeQuote(id), invalidate);
  const toDiary = useSectionMutation((id: string) => trackerApi.addQuoteToDiary(id), {
    ...invalidate,
    success: "Цитата добавлена в дневник",
  });
  return { add, update, remove, toDiary };
}

/** Изменить и удалить отдельную заметку позиции; после изменения список перечитывается */
export function useItemNotes() {
  const invalidate = { invalidate: trackerKeys.all };
  const update = useSectionMutation(
    ({ id, text }: { readonly id: string; readonly text: string }) =>
      trackerApi.updateNote(id, text),
    invalidate,
  );
  const remove = useSectionMutation((id: string) => trackerApi.removeNote(id), invalidate);
  return { update, remove };
}

/** Перечитать, пересмотреть или переиграть: прошлый раз сохраняется в истории позиции */
export function useRestartItem() {
  return useSectionMutation((id: string) => trackerApi.restart(id), {
    invalidate: trackerKeys.all,
    success: "Прошлый раз сохранён в истории",
  });
}

export function useImportLivelib() {
  return useSectionMutation((file: File) => trackerApi.importLivelib(file), {
    invalidate: trackerKeys.all,
    success: (_file, { created, skipped }) =>
      `Импортировано книг: ${created}, уже были: ${skipped}`,
  });
}

export function useAddToDiary() {
  return useSectionMutation((id: string) => trackerApi.addToDiary(id), {
    invalidate: trackerKeys.all,
    success: "Запись добавлена в дневник",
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

export function useCreatePublicationDraft() {
  return useSectionMutation((id: string) => trackerApi.createPublicationDraft(id), {
    invalidate: trackerKeys.all,
    success: "Заготовка поста создана",
  });
}

/** Сверить посты с публикациями и перечитать трекер, если ссылки на удалённые убраны */
async function syncPublicationLinks(queryClient: QueryClient): Promise<number> {
  const cleared = await trackerApi.syncPublicationLinks();
  if (cleared) {
    await queryClient.invalidateQueries({ queryKey: trackerKeys.all });
  }
  return cleared;
}

/** Сверить ссылки на заготовки постов: заготовку могли удалить в разделе «Публикации» */
export function useSyncPublicationLinks(enabled: boolean) {
  const queryClient = useQueryClient();
  useQuery({
    queryKey: ["tracker-publication-links"],
    queryFn: () => syncPublicationLinks(queryClient),
    enabled,
    retry: false,
  });
}

/**
 * Сообщить публикациям виды их позиций: у старых постов вида нет, а у позиции его могли
 * сменить. Публикации перечитываются после каждой сверки: виды мог исправить и сам трекер
 */
export function useSyncPublicationKinds(enabled: boolean, refresh: () => Promise<void>) {
  const queryClient = useQueryClient();
  useQuery({
    queryKey: ["tracker-publication-kinds"],
    queryFn: async () => {
      const cleared = await syncPublicationLinks(queryClient);
      await refresh();
      return cleared;
    },
    enabled,
    // Вид могли сменить только что: сверка идёт при каждом открытии отбора
    staleTime: 0,
    retry: false,
  });
}

/** Чего нет в трекере и чего нет в публикации; сравнивается заново при каждом открытии окна */
export function useSyncMaterials(publicationId: string) {
  return useQuery({
    // Ключ вне trackerKeys.all: после переноса окно закрывается, сравнивать снова незачем
    queryKey: ["tracker-publication-materials", publicationId],
    queryFn: async ({ signal }) => {
      const [tracker, publication] = await Promise.all([
        trackerApi.missingMaterials(publicationId, "tracker", signal),
        trackerApi.missingMaterials(publicationId, "publication", signal),
      ]);
      return { tracker, publication };
    },
    staleTime: 0,
    gcTime: 0,
  });
}

/** Отмеченное для каждой стороны */
export type SyncChoice = Readonly<Record<SyncTarget, ChosenMaterials>>;

/**
 * Перенести отмеченное в обе стороны. Часть могла перенестись и до ошибки, поэтому
 * refresh перечитывает публикацию в редакторе в любом случае
 */
export function useAddSyncMaterials(publicationId: string, refresh: () => Promise<void>) {
  const send = async (target: SyncTarget, chosen: ChosenMaterials) => {
    if (materialsCount(chosen)) {
      reportAddedMaterials(target, await trackerApi.addMaterials(publicationId, target, chosen));
    }
  };
  return useSectionMutation(
    async (choice: SyncChoice) => {
      await send("tracker", choice.tracker);
      if (!materialsCount(choice.publication)) {
        return;
      }
      try {
        await send("publication", choice.publication);
      } finally {
        await refresh();
      }
    },
    { invalidate: trackerKeys.all, refreshOnError: true },
  );
}

/** Сколько всего картинок, цитат и заметок */
export function materialsCount({ images, quotes, notes }: ChosenMaterials): number {
  return images.length + quotes.length + notes.length;
}

const SYNC_REPORTS = {
  tracker: {
    added: "Добавлено в трекер",
    known: "Всё отмеченное уже есть в трекере",
    rejected: (count: number) =>
      `Не перенесено картинок: ${count}. Файл слишком большой или удалён`,
  },
  publication: {
    added: "Добавлено в публикацию",
    known: "Всё отмеченное уже есть в публикации",
    rejected: (count: number) =>
      `Не перенесено в публикацию: ${count}. Файл слишком большой или удалён либо план полон`,
  },
} as const satisfies Record<SyncTarget, unknown>;

/** Сообщить, сколько перенесено и сколько другая сторона не приняла */
function reportAddedMaterials(
  target: SyncTarget,
  { images, quotes, notes, rejected }: AddedMaterials,
) {
  const report = SYNC_REPORTS[target];
  if (images + quotes + notes) {
    toast.success(`${report.added}: картинок ${images}, цитат ${quotes}, заметок ${notes}`);
  } else if (!rejected) {
    toast.info(report.known);
  }
  if (rejected) {
    toast.warning(report.rejected(rejected));
  }
}

interface ShownPass {
  /** Выбранный прошлый раз или undefined, если показан нынешний */
  readonly pass: TrackedPass | undefined;
  /** Позиция с полями выбранного раза поверх общих: название, кадры, цитаты */
  readonly shown: TrackedItem;
  readonly passId: string | null;
  readonly setPassId: (passId: string | null) => void;
}

/** Какой раз позиции показан: нынешний или один из прошлых */
export function useShownPass(item: TrackedItem, initialPassId: string | null = null): ShownPass {
  const [passId, setPassId] = useState(initialPassId);
  const pass = item.passes.find((record) => record.id === passId);
  const shown: TrackedItem = pass ? { ...item, ...pass, id: item.id } : item;
  return { pass, shown, passId: pass?.id ?? null, setPassId };
}
