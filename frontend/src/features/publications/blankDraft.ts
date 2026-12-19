import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

import type { Publication } from "./api";
import { useDiscardPublication } from "./hooks";
import type { EditablePlanPoint } from "./plan";
import { htmlToPlain } from "./text";

/** Отметка в состоянии истории: заготовку только что создала кнопка «Новая заготовка» */
export const FRESH_DRAFT_STATE = { freshDraft: true } as const;

/** Что набрано в открытой публикации: заголовок, текст и план из редактора */
export interface DraftContent {
  readonly title: string;
  readonly text: string;
  readonly plan: ReadonlyArray<EditablePlanPoint>;
}

/** В заготовке ничего нет: ни заголовка, ни текста, ни плана, ни картинок, ни цитат */
export function isBlankDraft(publication: Publication, content: DraftContent): boolean {
  return (
    publication.status === "draft" &&
    !content.title.trim() &&
    !htmlToPlain(content.text).trim() &&
    content.plan.every((point) => !point.text.trim()) &&
    !publication.illustrations.length &&
    !publication.quotes.length
  );
}

function isFreshDraft(state: unknown): boolean {
  return typeof state === "object" && state !== null && "freshDraft" in state;
}

/**
 * Удаляет новую заготовку, если из неё ушли, ничего не написав: иначе в списке
 * копятся пустые «Без названия». Старые публикации не трогает, даже пустые
 */
export function useDiscardBlankDraft(publication: Publication, content: DraftContent) {
  const fresh = isFreshDraft(useLocation().state);
  const { mutate: discard } = useDiscardPublication();
  const latest = useRef({ publication, content });
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    latest.current = { publication, content };
  });

  useEffect(() => {
    if (!fresh) {
      return undefined;
    }
    // StrictMode снимает и сразу ставит эффект заново: удаляем только после настоящего ухода
    clearTimeout(pending.current);
    return () => {
      pending.current = setTimeout(() => {
        const { publication: last, content: typed } = latest.current;
        if (isBlankDraft(last, typed)) {
          discard(last.id);
        }
      });
    };
  }, [fresh, discard]);
}
