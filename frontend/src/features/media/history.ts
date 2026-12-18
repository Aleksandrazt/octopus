import { useCallback, useState } from "react";

/** Сколько шагов отмены хранить: больше почти никогда не нужно, а память не бесконечна */
export const HISTORY_LIMIT = 100;

/** Изменения одного ползунка подряд быстрее этого склеиваются в один шаг отмены */
export const COALESCE_MS = 700;

export interface History<T> {
  readonly past: ReadonlyArray<T>;
  readonly present: T;
  readonly future: ReadonlyArray<T>;
  /** Ключ и время последнего изменения, чтобы склеивать серию правок одного значения */
  readonly lastKey: string | null;
  readonly lastAt: number;
}

export function createHistory<T>(present: T): History<T> {
  return { past: [], present, future: [], lastKey: null, lastAt: 0 };
}

/**
 * Новое состояние. Правки с одинаковым ключом подряд (ход ползунка) заменяют
 * текущее состояние и не плодят шаги отмены
 */
export function pushHistory<T>(
  history: History<T>,
  next: T,
  key: string | null = null,
  now = Date.now(),
): History<T> {
  if (Object.is(next, history.present)) {
    return history;
  }
  const coalesce = key !== null && key === history.lastKey && now - history.lastAt < COALESCE_MS;
  const past = coalesce ? history.past : [...history.past, history.present].slice(-HISTORY_LIMIT);
  return { past, present: next, future: [], lastKey: key, lastAt: now };
}

export function undoHistory<T>(history: History<T>): History<T> {
  const previous = history.past.at(-1);
  if (previous === undefined) {
    return history;
  }
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
    lastKey: null,
    lastAt: 0,
  };
}

export function redoHistory<T>(history: History<T>): History<T> {
  const [next, ...future] = history.future;
  if (next === undefined) {
    return history;
  }
  return {
    past: [...history.past, history.present],
    present: next,
    future,
    lastKey: null,
    lastAt: 0,
  };
}

/** Новое значение задано функцией от текущего, как в setState */
function isUpdater<T>(next: T | ((current: T) => T)): next is (current: T) => T {
  return typeof next === "function";
}

/** Состояние с отменой и повтором для редакторов */
export function useHistory<T>(initial: T) {
  const [history, setHistory] = useState(() => createHistory(initial));
  const push = useCallback(
    (next: T | ((current: T) => T), key: string | null = null) =>
      setHistory((current) =>
        pushHistory(current, isUpdater(next) ? next(current.present) : next, key),
      ),
    [],
  );
  const undo = useCallback(() => setHistory(undoHistory), []);
  const redo = useCallback(() => setHistory(redoHistory), []);
  const reset = useCallback((value: T) => setHistory(createHistory(value)), []);
  return {
    value: history.present,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    push,
    undo,
    redo,
    reset,
  };
}
