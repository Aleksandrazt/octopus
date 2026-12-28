import { ExternalLink, X } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";
import { Link } from "react-router";

import { Slot } from "@/app/Slot";
import { Input } from "@/components/ui";
import { MAX_TAGS, parseTags } from "@/lib/tags";

import type { Publication } from "./api";
import { usePublicationTags, useUpdatePublication } from "./hooks";
import { publicationSource, SOURCE_LABELS, SOURCE_LINK_LABELS } from "./sources";

interface PublicationMetaProps {
  readonly publication: Publication;
  /** Досохранить правки редактора перед обменом с источником */
  readonly flush: () => Promise<void>;
  /** Перечитать публикацию после того, как источник её дополнил */
  readonly refresh: () => Promise<void>;
}

/** Источник публикации с действиями его раздела и теги под заголовком */
export function PublicationMeta({ publication, flush, refresh }: PublicationMetaProps) {
  const { id, sourceKey } = publication;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <SourceLink publication={publication} />
      {sourceKey ? (
        <Slot
          name="publicationSourceActions"
          props={{ publicationId: id, sourceKey, flush, refresh }}
        />
      ) : null}
      <TagsField publication={publication} />
    </div>
  );
}

/** Ссылка на позицию трекера или заметку, из которой создана публикация */
function SourceLink({ publication }: { readonly publication: Publication }) {
  const source = publicationSource(publication.sourceKey);
  if (source.kind === "none" || !source.href) {
    return null;
  }
  return (
    <Link
      to={source.href}
      title={SOURCE_LABELS[source.kind]}
      className="inline-flex items-center gap-1 text-accent hover:underline"
    >
      <ExternalLink className="size-3.5" />
      {SOURCE_LINK_LABELS[source.kind]}
    </Link>
  );
}

/** Теги чипами: Enter или запятая добавляют, Backspace в пустом поле убирает последний */
function TagsField({ publication }: { readonly publication: Publication }) {
  const update = useUpdatePublication(publication.id);
  const { data: known = [] } = usePublicationTags();
  const [draft, setDraft] = useState("");
  const suggestionsId = useId();
  // Свой список, а не publication.tags: тот обновится только после перезапроса, и быстрый
  // второй тег ушёл бы на сервер без первого
  const [tags, setTags] = useState(publication.tags);

  const save = (next: string[]) => {
    if (next.join() === tags.join()) {
      return;
    }
    const previous = tags;
    setTags(next);
    // Не сохранилось — показываем то, что на сервере осталось
    update.mutate({ tags: next }, { onError: () => setTags(previous) });
  };
  const commit = () => {
    if (draft.trim()) {
      save(parseTags([...tags, draft].join(",")));
    }
    setDraft("");
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commit();
    } else if (event.key === "Backspace" && !draft && tags.length) {
      save(tags.slice(0, -1));
    }
  };

  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
      {tags.length ? (
        <ul aria-label="Теги публикации" className="flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <li
              key={tag}
              className="inline-flex items-center gap-1 rounded-full bg-section-notes/15 py-0.5 pr-1 pl-2.5 text-xs"
            >
              #{tag}
              <button
                type="button"
                aria-label={`Убрать тег ${tag}`}
                className="rounded-full p-0.5 hover:bg-section-notes/30"
                onClick={() => save(tags.filter((item) => item !== tag))}
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Input
        aria-label="Добавить тег"
        list={suggestionsId}
        value={draft}
        disabled={tags.length >= MAX_TAGS}
        placeholder={tags.length ? "ещё тег" : "Теги: рецензия, кино — Enter добавляет"}
        className="w-auto min-w-40 flex-1"
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={commit}
      />
      <datalist id={suggestionsId}>
        {known
          .filter(({ name }) => !tags.includes(name))
          .map(({ name }) => (
            <option key={name} value={name} />
          ))}
      </datalist>
    </div>
  );
}
