import { QuoteList } from "@/components/ui/QuoteList";

import type { Publication } from "./api";
import { useAddQuote, useRemoveQuote, useUpdateQuote } from "./hooks";

/** Цитаты для поста: текст и откуда он, с быстрым копированием в редактор */
export function QuotesTab({ publication }: { readonly publication: Publication }) {
  const add = useAddQuote(publication.id);
  const update = useUpdateQuote(publication.id);
  const remove = useRemoveQuote(publication.id);
  return (
    <QuoteList
      quotes={publication.quotes}
      onAdd={(draft) => add.mutateAsync(draft)}
      onUpdate={(id, draft) => update.mutateAsync({ id, ...draft })}
      onRemove={(id) => remove.mutateAsync(id)}
      emptyText="Цитат пока нет. Сохрани сюда фразы из книги или фильма, чтобы не потерять их до поста. Цитаты позиции из трекера появятся здесь сами."
    />
  );
}
