import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { notesApi, type NoteChanges, type NoteFilter, type StepChanges } from "./api";

export const noteKeys = {
  all: ["notes"] as const,
  lists: () => [...noteKeys.all, "list"] as const,
  list: (filter: NoteFilter) => [...noteKeys.lists(), filter] as const,
  note: (id: string) => [...noteKeys.all, "note", id] as const,
  tags: () => [...noteKeys.all, "tags"] as const,
  folders: () => [...noteKeys.all, "folders"] as const,
  inbox: () => [...noteKeys.all, "inbox"] as const,
  features: () => [...noteKeys.all, "features"] as const,
};

/** Записи с подгрузкой следующих страниц: сначала недавно изменённые */
export function useNoteList(filter: NoteFilter) {
  const query = useInfiniteQuery({
    queryKey: noteKeys.list(filter),
    queryFn: ({ pageParam, signal }) => notesApi.list(filter, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  return { ...query, notes: query.data?.pages.flatMap((page) => page.items) ?? [] };
}

export function useNote(id: string) {
  return useQuery({
    queryKey: noteKeys.note(id),
    queryFn: ({ signal }) => notesApi.read(id, signal),
  });
}

export function useTags() {
  return useQuery({ queryKey: noteKeys.tags(), queryFn: ({ signal }) => notesApi.tags(signal) });
}

export function useFolders() {
  return useQuery({
    queryKey: noteKeys.folders(),
    queryFn: ({ signal }) => notesApi.folders(signal),
  });
}

export function useInboxCount() {
  return useQuery({
    queryKey: noteKeys.inbox(),
    queryFn: ({ signal }) => notesApi.inboxCount(signal),
  });
}

/** Подключены ли публикации: от этого зависит кнопка «Заготовка поста» */
export function useNotesFeatures() {
  return useQuery({
    queryKey: noteKeys.features(),
    queryFn: ({ signal }) => notesApi.features(signal),
    staleTime: Infinity,
  });
}

/**
 * Правка записи меняет списки, теги и счётчики папок. Открытую запись не перечитываем:
 * её поля ведёт редактор, и ответ на старый запрос не должен перетереть свежий ввод
 */
function useInvalidateNotes() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: noteKeys.all,
      predicate: (query) => query.queryKey[1] !== "note" && query.queryKey[1] !== "features",
    });
}

/** Перечитать одну запись, например после правки шагов */
function useRefreshNote(id: string) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateNotes();
  return async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: noteKeys.note(id) }),
      invalidate(),
    ]);
  };
}

function notifyError(error: Error) {
  toast.error(error.message);
}

export function useCreateNote() {
  const invalidate = useInvalidateNotes();
  return useMutation({
    mutationFn: (changes: NoteChanges) => notesApi.create(changes),
    onSuccess: invalidate,
    onError: notifyError,
  });
}

/** Автосохранение полей редактора: ошибку показывает подпись «Не сохранено» */
export function useSaveNote(id: string) {
  const invalidate = useInvalidateNotes();
  return useMutation({
    mutationFn: (changes: NoteChanges) => notesApi.update(id, changes),
    onSuccess: invalidate,
  });
}

/** Переключатели и списки: после ответа перечитываем и саму запись */
export function useChangeNote(id: string) {
  const refresh = useRefreshNote(id);
  return useMutation({
    mutationFn: (changes: NoteChanges) => notesApi.update(id, changes),
    onSuccess: refresh,
    onError: notifyError,
  });
}

export function useDeleteNote() {
  const invalidate = useInvalidateNotes();
  return useMutation({
    mutationFn: (id: string) => notesApi.remove([id]),
    onSuccess: async () => {
      toast.success("Запись удалена");
      await invalidate();
    },
    onError: notifyError,
  });
}

/** Перенос записи в папку или во «Входящие» (folderId = null) по id, без открытия записи */
export function useMoveNote() {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateNotes();
  return useMutation({
    mutationFn: ({ id, folderId }: { id: string; folderId: string | null }) =>
      notesApi.update(id, { folderId }),
    onSuccess: async (_, { id }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: noteKeys.note(id) }),
        invalidate(),
      ]);
    },
    onError: notifyError,
  });
}

/** Заготовка поста из записи; повторный вызов возвращает ту же заготовку */
export function useDraftPost(id: string) {
  const refresh = useRefreshNote(id);
  return useMutation({
    mutationFn: () => notesApi.draftPost(id),
    onSuccess: async () => {
      toast.success("Заготовка поста готова в разделе «Публикации»");
      await refresh();
    },
    onError: notifyError,
  });
}

export function useAddStep(noteId: string) {
  const refresh = useRefreshNote(noteId);
  return useMutation({
    mutationFn: (text: string) => notesApi.addStep(noteId, text),
    onSuccess: refresh,
    onError: notifyError,
  });
}

export function useChangeStep(noteId: string) {
  const refresh = useRefreshNote(noteId);
  return useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: StepChanges }) =>
      notesApi.updateStep(id, changes),
    onSuccess: refresh,
    onError: notifyError,
  });
}

export function useDeleteStep(noteId: string) {
  const refresh = useRefreshNote(noteId);
  return useMutation({
    mutationFn: (id: string) => notesApi.removeStep(id),
    onSuccess: refresh,
    onError: notifyError,
  });
}

export function useCreateFolder() {
  const invalidate = useInvalidateNotes();
  return useMutation({
    mutationFn: (name: string) => notesApi.createFolder(name),
    onSuccess: invalidate,
    onError: notifyError,
  });
}

export function useRenameFolder() {
  const invalidate = useInvalidateNotes();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => notesApi.renameFolder(id, name),
    onSuccess: invalidate,
    onError: notifyError,
  });
}

/** Записи удалённой папки не пропадают, а возвращаются во «Входящие» */
export function useDeleteFolder() {
  const invalidate = useInvalidateNotes();
  return useMutation({
    mutationFn: (id: string) => notesApi.removeFolder(id),
    onSuccess: async () => {
      toast.success("Папка удалена, её записи во «Входящих»");
      await invalidate();
    },
    onError: notifyError,
  });
}
