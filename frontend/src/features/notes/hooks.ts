import { type Query, useQuery } from "@tanstack/react-query";

import { several, useSectionMutation } from "@/api/mutations";
import { useCursorList } from "@/api/useCursorList";

import {
  notesApi,
  type NoteChanges,
  type NoteFilter,
  type NotePlace,
  type StepChanges,
} from "./api";

const noteKeys = {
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
  const list = useCursorList(noteKeys.list(filter), (cursor, signal) =>
    notesApi.list(filter, cursor, signal),
  );
  return { ...list, notes: list.items };
}

export function useNote(id: string) {
  return useQuery({
    queryKey: noteKeys.note(id),
    queryFn: ({ signal }) => notesApi.get(id, signal),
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
const NOTES_CHANGED = {
  queryKey: noteKeys.all,
  predicate: (query: Query) => query.queryKey[1] !== "note" && query.queryKey[1] !== "features",
};

/** Списки и одна запись, например после правки шагов */
const noteChanged = (id: string) => several(noteKeys.note(id), NOTES_CHANGED);

export function useCreateNote() {
  return useSectionMutation((changes: NoteChanges) => notesApi.create(changes), {
    invalidate: NOTES_CHANGED,
  });
}

/** Автосохранение полей редактора: ошибку показывает подпись «Не сохранено» */
export function useSaveNote(id: string) {
  return useSectionMutation((changes: NoteChanges) => notesApi.update(id, changes), {
    invalidate: NOTES_CHANGED,
    silent: true,
  });
}

/** Переключатели и списки: после ответа перечитываем и саму запись */
export function useChangeNote(id: string) {
  return useSectionMutation((changes: NoteChanges) => notesApi.update(id, changes), {
    invalidate: noteChanged(id),
  });
}

export function useDeleteNote() {
  return useSectionMutation((id: string) => notesApi.remove(id), {
    invalidate: NOTES_CHANGED,
    success: "Запись удалена",
  });
}

/** Перенос записи в папку или во «Входящие» (folderId = null) по id, без открытия записи */
export function useMoveNote() {
  return useSectionMutation(
    ({ id, folderId }: { id: string; folderId: string | null }) =>
      notesApi.update(id, { folderId }),
    { invalidate: ({ id }) => noteChanged(id) },
  );
}

/** Заготовка поста из записи; повторный вызов возвращает ту же заготовку */
export function useDraftPost(id: string) {
  return useSectionMutation(() => notesApi.draftPost(id), {
    invalidate: noteChanged(id),
    success: "Заготовка поста готова в разделе «Публикации»",
  });
}

export function useAddStep(noteId: string) {
  return useSectionMutation((text: string) => notesApi.addStep(noteId, text), {
    invalidate: noteChanged(noteId),
  });
}

export function useChangeStep(noteId: string) {
  return useSectionMutation(
    ({ id, changes }: { id: string; changes: StepChanges }) => notesApi.updateStep(id, changes),
    { invalidate: noteChanged(noteId) },
  );
}

export function useDeleteStep(noteId: string) {
  return useSectionMutation((id: string) => notesApi.removeStep(id), {
    invalidate: noteChanged(noteId),
  });
}

export function useCreateFolder() {
  return useSectionMutation((name: string) => notesApi.createFolder(name), {
    invalidate: NOTES_CHANGED,
  });
}

export function useRenameFolder() {
  return useSectionMutation(
    ({ id, name }: { id: string; name: string }) => notesApi.renameFolder(id, name),
    { invalidate: NOTES_CHANGED },
  );
}

/** Записи удалённой папки не пропадают, а возвращаются во «Входящие» */
export function useDeleteFolder() {
  return useSectionMutation((id: string) => notesApi.removeFolder(id), {
    invalidate: NOTES_CHANGED,
    success: "Папка удалена, её записи во «Входящих»",
  });
}

/** Название места для подписи: у «Всех записей» его нет, отбор не выбран */
export function usePlaceTitle(place: NotePlace): string | undefined {
  const folders = useFolders().data ?? [];
  if (typeof place === "string") {
    return place === "inbox" ? "Входящие" : undefined;
  }
  return folders.find((folder) => folder.id === place.folderId)?.name;
}
