import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { publicationsApi, type Publication } from "./api";
import type { DraftContent } from "./blankDraft";
import { publicationKeys } from "./hooks";

interface ReturnRefreshOptions {
  /** Что сейчас набрано в редакторе */
  readonly content: DraftContent;
  /** Есть несохранённое или идёт действие с текстом: своё важнее ответа сервера */
  readonly busy: boolean;
  readonly onFresh: (publication: Publication) => void;
}

function sameContent(left: DraftContent, right: DraftContent): boolean {
  return left.title === right.title && left.text === right.text && left.plan === right.plan;
}

/**
 * Перечитывает публикацию при возврате в окно: её могли изменить в другой вкладке
 * браузера, и правка устаревшего текста затёрла бы те изменения. Если за время запроса
 * начали печатать, ответ отбрасывается
 */
export function useReturnRefresh(id: string, options: ReturnRefreshOptions) {
  const queryClient = useQueryClient();
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });

  useEffect(() => {
    let loading = false;
    let left = false;
    const refresh = async () => {
      const { content, busy } = latest.current;
      if (loading || busy || document.visibilityState === "hidden") {
        return;
      }
      loading = true;
      try {
        const fresh = await publicationsApi.get(id);
        const now = latest.current;
        if (!left && !now.busy && sameContent(content, now.content)) {
          queryClient.setQueryData(publicationKeys.detail(id), fresh);
          now.onFresh(fresh);
        }
      } catch {
        // Фоновая сверка: без связи остаётся текст с экрана, сбой сохранения покажет подпись
      } finally {
        loading = false;
      }
    };
    const handleReturn = () => void refresh();
    window.addEventListener("focus", handleReturn);
    document.addEventListener("visibilitychange", handleReturn);
    return () => {
      left = true;
      window.removeEventListener("focus", handleReturn);
      document.removeEventListener("visibilitychange", handleReturn);
    };
  }, [id, queryClient]);
}
