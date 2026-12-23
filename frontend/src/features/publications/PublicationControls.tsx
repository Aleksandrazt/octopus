import { BookHeart, BookPlus, ExternalLink } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import { Button, Input, ChoiceSelect } from "@/components/ui";
import { entryLink } from "@/lib/diaryEntryLink";
import { safeHref } from "@/lib/safeHref";

import { PUBLICATION_KINDS, type EditableStatus, type Publication } from "./api";
import { useAddToDiary, usePublicationsDiaryConnected, useUpdatePublication } from "./hooks";
import { KIND_LABELS, localIsoDate, STATUS_LABELS } from "./options";

const EDITABLE_STATUSES: ReadonlyArray<EditableStatus> = ["draft", "in_progress"];
export function StatusSelect({ publication }: { readonly publication: Publication }) {
  const update = useUpdatePublication(publication.id);
  return (
    <ChoiceSelect
      aria-label="Статус"
      className="w-auto"
      choices={EDITABLE_STATUSES}
      label={(status) => STATUS_LABELS[status]}
      value={publication.status}
      disabled={update.isPending}
      onChoose={(status) => update.mutate({ status })}
    >
      {publication.status === "published" ? (
        <option value="published" disabled>
          {STATUS_LABELS.published}
        </option>
      ) : null}
    </ChoiceSelect>
  );
}
/** Выложенный пост: ссылка на него и запись в дневнике */
export function PublishedBar({ publication }: { readonly publication: Publication }) {
  const update = useUpdatePublication(publication.id);
  const addToDiary = useAddToDiary(publication.id);
  const diaryConnected = usePublicationsDiaryConnected();
  const [postUrl, setPostUrl] = useState(publication.postUrl ?? "");
  const diaryDate = publication.publishedAt ? localIsoDate(publication.publishedAt) : null;
  const postHref = safeHref(publication.postUrl);

  const saveUrl = () => {
    const next = postUrl.trim() || null;
    if (next !== publication.postUrl) {
      update.mutate({ postUrl: next });
    }
  };

  return (
    <section
      aria-label="Пост выложен"
      className="flex flex-wrap items-center gap-3 rounded-xl border border-success/30 bg-success/10 px-3 py-2 text-sm"
    >
      <span className="text-success">
        Выложено
        {publication.publishedAt ? ` ${publication.publishedAt.toLocaleDateString("ru-RU")}` : ""}
      </span>
      <Input
        aria-label="Ссылка на пост"
        placeholder="https://t.me/…"
        className="w-auto min-w-56 flex-1"
        value={postUrl}
        onChange={(event) => setPostUrl(event.target.value)}
        onBlur={saveUrl}
      />
      {postHref ? (
        <a
          href={postHref}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex items-center gap-1 text-accent hover:underline"
        >
          <ExternalLink className="size-3.5" />
          Пост
        </a>
      ) : null}
      {publication.diaryEntryId && diaryDate ? (
        <Link
          to={entryLink({ id: publication.diaryEntryId, date: diaryDate })}
          className="inline-flex items-center gap-1 text-danger hover:underline"
        >
          <BookHeart className="size-3.5" />
          Запись в дневнике
        </Link>
      ) : null}
      {!publication.diaryEntryId && diaryConnected ? (
        <Button disabled={addToDiary.isPending} onClick={() => addToDiary.mutate()}>
          <BookPlus className="size-4" />
          Добавить в дневник
        </Button>
      ) : null}
    </section>
  );
}
export function KindSelect({ publication }: { readonly publication: Publication }) {
  const update = useUpdatePublication(publication.id);
  return (
    <ChoiceSelect
      aria-label="Вид"
      className="w-auto"
      choices={PUBLICATION_KINDS}
      label={(kind) => KIND_LABELS[kind]}
      value={publication.kind}
      disabled={update.isPending}
      onChoose={(kind) => update.mutate({ kind })}
    />
  );
}
