import {
  type InvalidateQueryFilters,
  type QueryClient,
  type QueryKey,
  useMutation,
  type UseMutationOptions,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";

import { notifyError } from "@/lib/notify";

/** Данные для перечитывания: ключ запроса или фильтр TanStack Query, например с predicate */
type RefreshTarget = QueryKey | InvalidateQueryFilters;

/** Несколько наборов данных, которые правка меняет разом */
class RefreshTargets {
  constructor(readonly targets: ReadonlyArray<RefreshTarget>) {}
}

/** Перечитать после правки несколько наборов данных: ключи или фильтры запросов */
export function several(...targets: ReadonlyArray<RefreshTarget>): RefreshTargets {
  return new RefreshTargets(targets);
}

type Refresh = RefreshTarget | RefreshTargets;

/**
 * Что перечитать после правки: постоянная цель или цель по аргументам и ответу.
 * Ответа нет, если перечитывание идёт и после ошибки (refreshOnError)
 */
type Invalidation<V, R> = Refresh | ((variables: V, result: R | undefined) => Refresh);

/** Текст сообщения об успехе: постоянный или по аргументам и ответу */
type SuccessMessage<V, R> = string | ((variables: V, result: R) => string | null);

/** Мгновенная правка закэшированных данных до ответа сервера */
interface Optimistic<V, D> {
  /** Запрос, данные которого правка меняет сразу */
  readonly queryKey: QueryKey;
  /** Данные после правки; до загрузки данных приходит undefined */
  readonly update: (data: D | undefined, variables: V) => D | undefined;
}

/** Снимок данных до мгновенной правки: к нему кэш возвращается при ошибке */
interface Snapshot<D> {
  readonly previous: D | undefined;
}

/** Настройки useMutation, которые передаются как есть, например gcTime или mutationKey */
type PassThrough<V, R, D> = Omit<
  UseMutationOptions<R, Error, V, Snapshot<D>>,
  "mutationFn" | "onMutate" | "onSuccess" | "onError" | "onSettled"
>;

interface SectionMutationOptions<V, R, D> extends PassThrough<V, R, D> {
  /** Данные раздела, которые меняет правка; без них правка ничего не перечитывает */
  readonly invalidate?: Invalidation<V, R>;
  /** Перечитать и после ошибки: часть изменений могла пройти, например часть файлов */
  readonly refreshOnError?: boolean;
  /** Сообщение после успеха; без него правка проходит молча */
  readonly success?: SuccessMessage<V, R>;
  /** Дополнительная реакция на успех до перечитывания, например сообщение о дублях */
  readonly onSuccess?: (result: R, variables: V) => unknown;
  /** Своё уведомление об ошибке вместо текста ошибки */
  readonly onError?: (error: Error, variables: V) => void;
  /** Не показывать ошибку уведомлением: её показывает сама форма или подпись сохранения */
  readonly silent?: boolean;
  /** Мгновенная правка кэша; при ошибке кэш возвращается, после ответа перечитывается */
  readonly optimistic?: Optimistic<V, D>;
}

function resolveRefresh<V, R>(
  invalidation: Invalidation<V, R>,
  variables: V,
  result: R | undefined,
): ReadonlyArray<RefreshTarget> {
  const refresh =
    typeof invalidation === "function" ? invalidation(variables, result) : invalidation;
  return refresh instanceof RefreshTargets ? refresh.targets : [refresh];
}

/** Ключ запроса, а не фильтр: ключ всегда массив */
function isQueryKey(target: RefreshTarget): target is QueryKey {
  return Array.isArray(target);
}

async function refreshTargets(
  queryClient: QueryClient,
  targets: ReadonlyArray<RefreshTarget>,
): Promise<void> {
  await Promise.all(
    targets.map((target) =>
      queryClient.invalidateQueries(isQueryKey(target) ? { queryKey: target } : target),
    ),
  );
}

/**
 * Правка раздела: после успеха показать сообщение и перечитать изменённые данные,
 * ошибку показать уведомлением. Опции добавляют мгновенную правку кэша, перечитывание
 * после ошибки, своё уведомление об ошибке или его отсутствие
 */
export function useSectionMutation<V = void, R = void, D = unknown>(
  mutationFn: (variables: V) => Promise<R>,
  options: SectionMutationOptions<V, R, D> = {},
) {
  const {
    invalidate,
    refreshOnError = false,
    success,
    onSuccess,
    onError = notifyError,
    silent = false,
    optimistic,
    ...passThrough
  } = options;
  const queryClient = useQueryClient();
  // Мгновенная правка всегда сверяется с сервером: и после успеха, и после отката
  const refreshAfterError = refreshOnError || optimistic !== undefined;
  const refresh = (variables: V, result: R | undefined) =>
    invalidate === undefined
      ? Promise.resolve()
      : refreshTargets(queryClient, resolveRefresh(invalidate, variables, result));

  return useMutation<R, Error, V, Snapshot<D>>({
    ...passThrough,
    mutationFn,
    onMutate: optimistic
      ? async (variables) => {
          await queryClient.cancelQueries({ queryKey: optimistic.queryKey });
          const previous = queryClient.getQueryData<D>(optimistic.queryKey);
          queryClient.setQueryData<D>(optimistic.queryKey, (data) =>
            optimistic.update(data, variables),
          );
          return { previous };
        }
      : undefined,
    onSuccess: async (result, variables) => {
      const message = typeof success === "function" ? success(variables, result) : success;
      if (message) {
        toast.success(message);
      }
      await onSuccess?.(result, variables);
      if (!refreshAfterError) {
        await refresh(variables, result);
      }
    },
    onError: (error, variables, snapshot) => {
      if (optimistic && snapshot) {
        queryClient.setQueryData(optimistic.queryKey, snapshot.previous);
      }
      if (!silent) {
        onError(error, variables);
      }
    },
    onSettled: refreshAfterError
      ? (result, _error, variables) => refresh(variables, result)
      : undefined,
  });
}
