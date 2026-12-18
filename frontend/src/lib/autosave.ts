import { useCallback, useEffect, useRef, useState } from "react";

import { ignoreHandled } from "@/lib/promises";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

/** Пауза во вводе, после которой правки сохраняются */
const AUTOSAVE_DELAY_MS = 800;

/**
 * Автосохранение поля: сохраняет значение после паузы во вводе и умеет дожать
 * несохранённое перед действием, которому нужен актуальный текст на сервере.
 * Запросы идут по одному, каждый отправляет самое свежее значение: ответ на
 * старый запрос не перетрёт более новый текст. Сохранённым значение считается
 * только после ответа сервера. Ошибку, пока поле на экране, показывает подпись «Не сохранено»
 * (failed); сбой досохранения после ухода получает onLeaveError, если save сам его не
 * показывает уведомлением
 */
export function useAutosave<T>(
  value: T,
  initial: T,
  save: (value: T) => Promise<unknown>,
  onLeaveError?: (error: unknown) => void,
) {
  // Ref — для сравнения в эффектах и обработчиках, состояние — для подписи «Сохранено»
  const savedRef = useRef(initial);
  const [saved, setSaved] = useState(initial);
  const [failed, setFailed] = useState(false);
  const latest = useRef(value);
  const saveRef = useRef(save);
  const leaveErrorRef = useRef(onLeaveError);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const debounced = useDebouncedValue(value, AUTOSAVE_DELAY_MS);

  useEffect(() => {
    latest.current = value;
    saveRef.current = save;
    leaveErrorRef.current = onLeaveError;
  });

  const markSaved = useCallback((next: T) => {
    savedRef.current = next;
    setSaved(next);
  }, []);

  /** Поставить в очередь сохранение последнего значения; промис отклоняется при ошибке */
  const push = useCallback(() => {
    const previous = queue.current;
    const run = (async () => {
      // Сохранения идут строго по очереди: следующее ждёт окончания предыдущего
      await previous;
      const next = latest.current;
      if (next === savedRef.current) {
        return;
      }
      await saveRef.current(next);
      markSaved(next);
      setFailed(false);
    })();
    queue.current = run.catch(() => setFailed(true));
    return run;
  }, [markSaved]);

  useEffect(() => {
    if (debounced !== savedRef.current) {
      // Сбой виден в подписи «Не сохранено»
      ignoreHandled(push());
    }
  }, [debounced, push]);

  // Уход со страницы раньше паузы во вводе: последнее значение досохраняется
  useEffect(
    () => () => {
      if (latest.current !== savedRef.current) {
        const saving = saveRef.current(latest.current);
        const report = leaveErrorRef.current;
        if (report) {
          void saving.catch(report);
        } else {
          // Ошибку показывает уведомлением сама мутация сохранения
          ignoreHandled(saving);
        }
      }
    },
    [],
  );

  /** Значение пришло с сервера: оно уже сохранено */
  const accept = useCallback(
    (next: T) => {
      latest.current = next;
      markSaved(next);
    },
    [markSaved],
  );

  return { flush: push, accept, dirty: value !== saved, failed };
}

/** Пока есть несохранённое, браузер переспрашивает перед закрытием вкладки */
export function useLeaveWarning(active: boolean) {
  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
}

/** Подпись состояния сохранения рядом с формой */
export function saveStatus(saving: boolean, failed: boolean, dirty: boolean): string {
  if (saving) {
    return "Сохраняю…";
  }
  if (failed) {
    return "Не сохранено";
  }
  return dirty ? "Есть правки" : "Сохранено";
}
