import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useSectionMutation } from "@/api/mutations";
import { useCursorList } from "@/api/useCursorList";
import { copyText } from "@/lib/clipboard";
import { downloadJson } from "@/lib/download";

import { credentialsApi, type NewSecret, type SecretChanges, type SecretFilter } from "./api";
import { exportFileName, readSecretsFile } from "./transfer";

const secretKeys = {
  all: ["credentials"] as const,
  lists: () => [...secretKeys.all, "list"] as const,
  list: (filter: SecretFilter) => [...secretKeys.lists(), filter] as const,
  detail: (id: string) => [...secretKeys.all, "detail", id] as const,
  groups: () => [...secretKeys.all, "groups"] as const,
};

/** Открытые значения не держим в кэше мутаций после того, как компонент их отпустил */
const NO_CACHE = { gcTime: 0 } as const;

/** Список записей с подгрузкой следующих страниц по курсору */
export function useSecretList(filter: SecretFilter) {
  const list = useCursorList(secretKeys.list(filter), (cursor, signal) =>
    credentialsApi.list(filter, cursor, signal),
  );
  return { ...list, secrets: list.items };
}

export function useSecret(id: string) {
  return useQuery({
    queryKey: secretKeys.detail(id),
    queryFn: ({ signal }) => credentialsApi.get(id, signal),
  });
}

/** Группы записей для фильтра и подсказок в форме */
export function useSecretGroups() {
  return useQuery({
    queryKey: secretKeys.groups(),
    queryFn: ({ signal }) => credentialsApi.groups(signal),
  });
}

/** Создание и правка из формы: ошибку показывает сама форма */
export function useCreateSecret() {
  return useSectionMutation((secret: NewSecret) => credentialsApi.create(secret), {
    invalidate: secretKeys.all,
    silent: true,
  });
}

export function useUpdateSecret(id: string) {
  return useSectionMutation((changes: SecretChanges) => credentialsApi.update(id, changes), {
    invalidate: secretKeys.all,
    silent: true,
  });
}

/**
 * Удалённую запись убираем из кэша, а не перечитываем: иначе открытая карточка
 * получит 404 и на мгновение покажет ошибку. Ошибку удаления показывает кнопка
 */
export function useDeleteSecret() {
  const queryClient = useQueryClient();
  return useSectionMutation((id: string) => credentialsApi.remove(id), {
    invalidate: secretKeys.lists(),
    onSuccess: (_deleted, id) => queryClient.removeQueries({ queryKey: secretKeys.detail(id) }),
    silent: true,
  });
}

/** Значение запрашивается по кнопке «Показать» и живёт только в состоянии мутации */
export function useRevealSecret() {
  return useSectionMutation((id: string) => credentialsApi.reveal(id), NO_CACHE);
}

/** Копирует открытое значение записи, не показывая его на экране */
export function useCopySecretValue() {
  return useSectionMutation(async (id: string) => copyText(await credentialsApi.reveal(id)), {
    ...NO_CACHE,
    success: "Значение скопировано",
  });
}

/** Выгружает все записи со значениями в JSON-файл; значения не остаются в кэше */
export function useExportSecrets() {
  return useSectionMutation(
    async () => {
      const file = await credentialsApi.exportAll();
      downloadJson(exportFileName(), file);
      return file.items.length;
    },
    { ...NO_CACHE, success: (_, count) => `Выгружено записей: ${count}` },
  );
}

/** Загружает записи из файла экспорта: новые создаются, совпавшие заменяются */
export function useImportSecrets() {
  return useSectionMutation(
    async (file: Blob) => credentialsApi.importFile(await readSecretsFile(file)),
    {
      ...NO_CACHE,
      invalidate: secretKeys.all,
      success: (_, { created, updated }) =>
        `Импорт завершён: создано ${created}, обновлено ${updated}`,
    },
  );
}
