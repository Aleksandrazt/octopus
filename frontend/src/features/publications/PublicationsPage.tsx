import { FileText, Megaphone, Plus, Trash2 } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router";

import { SECTIONS } from "@/app/sections";
import { Button, IconButton } from "@/components/ui/Button";
import { Confirm } from "@/components/ui/Dialog";
import { SectionIcon } from "@/components/ui/SectionIcon";
import { cn } from "@/lib/cn";

import { illustrationSrc, type Publication } from "./api";
import { useCreatePublication, useDeletePublication, usePublicationList } from "./hooks";
import {
  DEFAULT_TAB,
  formatDateTime,
  isListTab,
  LIST_TABS,
  STATUS_LABELS,
  STATUS_TONES,
  type ListTab,
} from "./options";
import { htmlToPlain } from "./text";

const PREVIEW_LENGTH = 220;

/** Список заготовок, постов в работе и выложенных; вкладка хранится в адресе */
export function PublicationsPage() {
  const [params, setParams] = useSearchParams();
  const tabParam = params.get("tab");
  const tab: ListTab = isListTab(tabParam) ? tabParam : DEFAULT_TAB;
  const navigate = useNavigate();
  const create = useCreatePublication();

  const createDraft = async () => {
    const id = await create.mutateAsync();
    await navigate(`/publications/${id}`);
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
        <SectionIcon section={SECTIONS.publications} />
        <span className="text-sm font-medium">{SECTIONS.publications.title}</span>
        <Button
          variant="primary"
          className="ml-auto"
          disabled={create.isPending}
          onClick={() => void createDraft().catch(() => undefined)}
        >
          <Plus className="size-4" />
          Новая заготовка
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-4 px-4 py-6 md:px-8">
          <nav aria-label="Статус" className="flex flex-wrap gap-1">
            {(Object.keys(LIST_TABS) as ListTab[]).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={tab === key}
                onClick={() => setParams({ tab: key }, { replace: true })}
                className={cn(
                  "inline-flex h-7 items-center rounded-full border border-line px-3 text-sm text-muted hover:text-ink",
                  tab === key && "border-amber-400/70 bg-amber-500/15 text-ink",
                )}
              >
                {LIST_TABS[key].label}
              </button>
            ))}
          </nav>
          <PublicationList tab={tab} onCreate={() => void createDraft().catch(() => undefined)} />
        </div>
      </div>
    </div>
  );
}

function PublicationList({
  tab,
  onCreate,
}: {
  readonly tab: ListTab;
  readonly onCreate: () => void;
}) {
  const {
    publications,
    isPending,
    isError,
    error,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = usePublicationList(LIST_TABS[tab].statuses);

  if (isPending) {
    return <p className="text-muted">Загрузка…</p>;
  }
  if (isError) {
    return (
      <p role="alert" className="text-red-300">
        Не удалось загрузить публикации: {error.message}
      </p>
    );
  }
  if (!publications.length) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-line px-6 py-12 text-center">
        <Megaphone className="size-10 text-faint" />
        <p className="max-w-sm text-sm text-muted">
          Здесь пусто. Начни заготовку вручную или создай её из трекера, когда отметишь
          просмотренное.
        </p>
        {tab !== "published" ? (
          <Button variant="primary" onClick={onCreate}>
            <Plus className="size-4" />
            Новая заготовка
          </Button>
        ) : null}
      </div>
    );
  }
  return (
    <>
      <ul className="flex flex-col gap-2">
        {publications.map((publication) => (
          <PublicationRow key={publication.id} publication={publication} />
        ))}
      </ul>
      {hasNextPage ? (
        <Button
          className="self-center"
          disabled={isFetchingNextPage}
          onClick={() => void fetchNextPage()}
        >
          Показать ещё
        </Button>
      ) : null}
    </>
  );
}

function PublicationRow({ publication }: { readonly publication: Publication }) {
  const remove = useDeletePublication();
  const navigate = useNavigate();
  const title = publication.title || "Без названия";
  const plain = htmlToPlain(publication.text);
  const preview = plain.length > PREVIEW_LENGTH ? `${plain.slice(0, PREVIEW_LENGTH)}…` : plain;
  const [cover] = publication.illustrations;

  return (
    <li
      aria-label={title}
      className="group flex gap-3 rounded-xl border border-line bg-panel p-3 hover:border-amber-400/50"
    >
      <button
        type="button"
        aria-label={`Открыть: ${title}`}
        onClick={() => void navigate(`/publications/${publication.id}`)}
        className="flex min-w-0 flex-1 gap-3 text-left"
      >
        <span className="relative size-16 shrink-0 overflow-hidden rounded-lg bg-raised">
          {cover ? (
            <img
              src={illustrationSrc(cover)}
              alt=""
              className="size-full object-cover"
              loading="lazy"
            />
          ) : (
            <FileText className="absolute inset-0 m-auto size-6 text-faint" />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{title}</span>
            <span
              className={cn(
                "shrink-0 rounded px-1.5 py-0.5 text-[11px]",
                STATUS_TONES[publication.status],
              )}
            >
              {STATUS_LABELS[publication.status]}
            </span>
          </span>
          <span className="line-clamp-2 text-xs text-muted">{preview || "Пока без текста"}</span>
          <span className="text-xs text-faint">
            Изменено {formatDateTime(publication.updatedAt)}
          </span>
        </span>
      </button>
      <Confirm
        trigger={
          <IconButton label={`Удалить: ${title}`} className="self-start">
            <Trash2 className="size-3.5" />
          </IconButton>
        }
        title="Удалить публикацию?"
        description={`«${title}», картинки, цитаты и версии удалятся без возможности восстановления. Запись в дневнике останется.`}
        confirmLabel="Удалить"
        onConfirm={() => remove.mutate(publication.id)}
      />
    </li>
  );
}
