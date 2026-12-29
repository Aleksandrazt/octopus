import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";

import { useSectionMutation } from "@/api/mutations";
import { useCursorList } from "@/api/useCursorList";
import { errorText } from "@/lib/errors";

import {
  moodboardsApi,
  type BoardChanges,
  type BoardDraft,
  type BoardFilter,
  type FolderDraft,
} from "./api";

const moodboardKeys = {
  all: ["moodboards"] as const,
  boards: (filter: BoardFilter) => [...moodboardKeys.all, "boards", filter] as const,
  folders: () => [...moodboardKeys.all, "folders"] as const,
};

/** Мудборды с подгрузкой следующих страниц: в папке по порядку, при поиске новые сверху */
export function useBoards(filter: BoardFilter) {
  const list = useCursorList(moodboardKeys.boards(filter), (cursor, signal) =>
    moodboardsApi.boards(filter, cursor, signal),
  );
  return { ...list, boards: list.items };
}

/**
 * Все мудборды позиции трекера: следующие страницы догружаются сами. После сбоя страницы
 * загрузка останавливается, а уже полученные мудборды остаются
 */
export function useItemBoards(trackerItemId: string) {
  const list = useBoards({ trackerItemId });
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = list;
  const canLoadMore = hasNextPage && !isFetching && !isFetchNextPageError;
  useEffect(() => {
    if (canLoadMore) {
      // Список читают сразу два места окна: второй вызов ждёт загрузку первого, а не отменяет её
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [canLoadMore, fetchNextPage]);
  return list;
}

export function useFolders() {
  return useQuery({
    queryKey: moodboardKeys.folders(),
    queryFn: ({ signal }) => moodboardsApi.folders(signal),
  });
}

/** Правка раздела: меняет списки, счётчики и обложки папок, поэтому перечитывается всё */
function useMoodboardMutation<T, R>(mutationFn: (variables: T) => Promise<R>) {
  return useSectionMutation(mutationFn, { invalidate: moodboardKeys.all });
}

/** Картинка нового мудборда: готовый файл или загрузка его из другого раздела */
export interface NewBoard {
  readonly draft: BoardDraft;
  readonly file: File | (() => Promise<File>);
  /**
   * Что сделать, когда картинка есть в мудбордах, например убрать фото из дневника.
   * duplicate — она там уже была, и название с заметками остались прежними
   */
  readonly onStored?: (duplicate: boolean) => Promise<void>;
}

/** Итог добавления: сколько новых, сколько уже было и что не получилось */
export interface AddedBoards {
  readonly added: number;
  readonly duplicates: number;
  readonly failed: number;
}

/** Поля, которые имеющийся мудборд получает от повторно добавленной картинки, если пусты */
const FILLED_FIELDS = ["folderId", "trackerItemId", "madeOn", "notes"] as const;

/**
 * Дописать имеющемуся мудборду папку, связь и другие поля, которых у него не было.
 * Заполненное не меняется; о другой папке или связи с трекером говорит уведомление
 */
async function fillEmpty(id: string, draft: BoardDraft): Promise<void> {
  const board = await moodboardsApi.get(id);
  const changes = Object.fromEntries(
    FILLED_FIELDS.filter((field) => draft[field] && !board[field]).map((field) => [
      field,
      draft[field],
    ]),
  );
  if (Object.keys(changes).length) {
    await moodboardsApi.update(id, changes);
  }
  if (draft.trackerItemId && board.trackerItemId && draft.trackerItemId !== board.trackerItemId) {
    toast.info(`«${board.title}» уже связан с другой позицией трекера`);
  }
  if (draft.folderId && board.folderId && draft.folderId !== board.folderId) {
    toast.info(`«${board.title}» уже лежит в другой папке`);
  }
}

/**
 * Добавить мудборды по одному, сохраняя порядок. Сбой одной картинки не прерывает
 * остальные: её название и причина видны в уведомлении. onStored вызывается только после
 * ответа сервиса, что картинка у него есть
 */
async function addEach(items: ReadonlyArray<NewBoard>): Promise<AddedBoards> {
  const result = { added: 0, duplicates: 0, failed: 0 };
  for (const { draft, file, onStored } of items) {
    try {
      const content = typeof file === "function" ? await file() : file;
      const { id, duplicate } = await moodboardsApi.add(content, draft);
      if (duplicate) {
        await fillEmpty(id, draft);
      }
      result[duplicate ? "duplicates" : "added"] += 1;
      await onStored?.(duplicate);
    } catch (error) {
      result.failed += 1;
      toast.error(`${draft.title}: ${errorText(error, "мудборд не сохранился")}`);
    }
  }
  return result;
}

export function useAddBoards() {
  return useSectionMutation(addEach, {
    invalidate: moodboardKeys.all,
    onSuccess: ({ added, duplicates }) => {
      if (added) {
        toast.success(`Добавлено мудбордов: ${added}`);
      }
      if (duplicates) {
        toast.info(`Уже были среди мудбордов: ${duplicates}`);
      }
    },
  });
}

export function useUpdateBoard() {
  return useMoodboardMutation(({ id, changes }: { id: string; changes: BoardChanges }) =>
    moodboardsApi.update(id, changes),
  );
}

export function useDeleteBoard() {
  return useMoodboardMutation((id: string) => moodboardsApi.remove(id));
}

export function useCreateFolder() {
  return useMoodboardMutation((draft: FolderDraft) => moodboardsApi.createFolder(draft));
}

export function useUpdateFolder() {
  return useMoodboardMutation(({ id, draft }: { id: string; draft: FolderDraft }) =>
    moodboardsApi.updateFolder(id, draft),
  );
}

export function useDeleteFolder() {
  return useMoodboardMutation((id: string) => moodboardsApi.removeFolder(id));
}
