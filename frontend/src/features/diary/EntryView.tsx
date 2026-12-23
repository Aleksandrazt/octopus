import { Activity, Pencil } from "lucide-react";
import { Link } from "react-router";

import { IconButton } from "@/components/ui/Button";

import type { Entry, Template } from "./api";
import { EntryValues } from "./EntryValues";
import { LongText } from "./LongText";
import { MediaCarousel } from "./MediaCarousel";
import { Quote } from "./Quote";
import { filledFields, quoteOf, titleFieldIds } from "./templates";

/**
 * Запись для чтения: тип, заголовок, значения полей шаблона, текст и карусель
 * фото и видео с подписями и тегами
 */
export function EntryView({
  entry,
  template,
  startPhotoId,
  onEdit,
}: {
  readonly entry: Entry;
  /** Шаблон особой записи; пока шаблоны грузятся, запись показывается без значений */
  readonly template: Template | undefined;
  /** Фото, на котором открыть карусель */
  readonly startPhotoId?: string;
  readonly onEdit: () => void;
}) {
  const quote = template ? quoteOf(template, entry) : null;
  // У цитаты текстовые поля уже стоят в подписи под ней
  // Значения, которые уже стоят в заголовке или в подписи цитаты, не повторяются
  const inTitle = template ? titleFieldIds(template) : new Set<string>();
  const values = (template ? filledFields(template, entry.values) : []).filter(
    ({ field }) => !(quote && field.kind === "text") && !inTitle.has(field.id),
  );
  const empty = !entry.title && !entry.text && !values.length && !entry.photos.length;

  return (
    <article
      aria-label={entry.title ?? "Запись"}
      className="flex flex-col gap-4 rounded-xl border border-line bg-panel p-4"
    >
      <header className="flex items-start gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          {template ? (
            <Link
              to={`/diary/progress/${template.id}`}
              className="inline-flex w-fit items-center gap-1 rounded-full bg-info/15 px-2.5 py-0.5 text-xs text-info hover:bg-info/25"
            >
              <Activity className="size-3" />
              {template.name}
            </Link>
          ) : null}
          {entry.title ? (
            <h2 className="text-xl font-semibold tracking-tight break-words">{entry.title}</h2>
          ) : null}
        </div>
        <IconButton label="Изменить" className="ml-auto" onClick={onEdit}>
          <Pencil className="size-4" />
        </IconButton>
      </header>
      {quote ? <Quote quote={quote} /> : null}
      <EntryValues values={values} />
      {entry.text && !quote ? <LongText text={entry.text} /> : null}
      <MediaCarousel media={entry.photos} startId={startPhotoId} />
      {empty ? (
        <p className="text-sm text-muted">Пустая запись. Нажми на карандаш, чтобы её заполнить.</p>
      ) : null}
    </article>
  );
}
