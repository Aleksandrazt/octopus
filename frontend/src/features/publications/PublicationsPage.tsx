import { FileText, Megaphone, Plus, Trash2 } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router";

import {
  Button,
  Confirm,
  EmptyState,
  IconButton,
  InlineNotice,
  SectionHeader,
} from "@/components/ui";
import { SECTIONS } from "@/app/sections";
import { WritingTabs } from "@/components/layout/WritingTabs";
import { keysOf } from "@/lib/choices";
import { cn } from "@/lib/cn";
import { ignoreHandled } from "@/lib/promises";

import { illustrationSrc, PUBLICATION_KINDS, type Publication, type PublicationKind } from "./api";
import { FRESH_DRAFT_STATE } from "./blankDraft";
import { useCreatePublication, useDeletePublication, usePublicationList } from "./hooks";
import {
  DEFAULT_KIND,
  DEFAULT_TAB,
  formatDateTime,
  isListTab,
  isPublicationKind,
  KIND_LABELS,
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
  const kindParam = params.get("kind");
  const kind: PublicationKind = isPublicationKind(kindParam) ? kindParam : DEFAULT_KIND;
  const choose = (changes: Record<string, string>) =>
    setParams({ tab, kind, ...changes }, { replace: true });
  const navigate = useNavigate();
  const create = useCreatePublication();

  const createDraft = async () => {
    const id = await create.mutateAsync(kind);
    await navigate(`/publications/${id}`, { state: FRESH_DRAFT_STATE });
  };

  return (
    <div className="flex h-full flex-col">
      <SectionHeader
        section={SECTIONS.notes}
        tabs={<WritingTabs />}
        actions={
          <Button
            variant="primary"
            aria-label="Новая заготовка"
            title="Новая заготовка"
            disabled={create.isPending}
            onClick={() => ignoreHandled(createDraft())}
          >
            <Plus className="size-4" />
            {/* На телефоне только значок, иначе подпись забирает место у названия раздела */}
            <span className="hidden sm:inline">Новая заготовка</span>
          </Button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-4 px-4 py-6 md:px-8">
          <nav aria-label="Вид" className="flex flex-wrap gap-1 border-b border-line pb-2">
            {PUBLICATION_KINDS.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={kind === key}
                onClick={() => choose({ kind: key })}
                className={cn(
                  "inline-flex h-8 items-center rounded-md px-3 text-sm text-muted hover:bg-raised hover:text-ink",
                  kind === key && "bg-raised font-medium text-ink",
                )}
              >
                {KIND_LABELS[key]}
              </button>
            ))}
          </nav>
          <nav aria-label="Статус" className="flex flex-wrap gap-1">
            {keysOf(LIST_TABS).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={tab === key}
                onClick={() => choose({ tab: key })}
                className={cn(
                  "inline-flex h-7 items-center rounded-full border border-line px-3 text-sm text-muted hover:text-ink",
                  tab === key && "border-section-notes/70 bg-section-notes/15 text-ink",
                )}
              >
                {LIST_TABS[key].label}
              </button>
            ))}
          </nav>
          <PublicationList tab={tab} kind={kind} onCreate={() => ignoreHandled(createDraft())} />
        </div>
      </div>
    </div>
  );
}

function PublicationList({
  tab,
  kind,
  onCreate,
}: {
  readonly tab: ListTab;
  readonly kind: PublicationKind;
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
  } = usePublicationList(LIST_TABS[tab].statuses, kind);

  if (isPending) {
    return <p className="text-muted">Загрузка…</p>;
  }
  if (isError) {
    return <InlineNotice>Не удалось загрузить публикации: {error.message}</InlineNotice>;
  }
  if (!publications.length) {
    return (
      <EmptyState
        icon={Megaphone}
        action={
          tab !== "published" ? (
            <Button variant="primary" onClick={onCreate}>
              <Plus className="size-4" />
              Новая заготовка
            </Button>
          ) : null
        }
      >
        {kind === "fiction"
          ? "Здесь пусто. Начни новый текст: рассказ, зарисовку или главу."
          : "Здесь пусто. Начни заготовку вручную или создай её из трекера, когда отметишь просмотренное."}
      </EmptyState>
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
      className="group flex gap-3 rounded-xl border border-line bg-panel p-3 hover:border-section-notes/50"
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
        subject={title}
        description="Публикация, картинки, цитаты и версии удалятся без возможности восстановления. Запись в дневнике останется."
        confirmLabel="Удалить"
        onConfirm={() => remove.mutate(publication.id)}
      />
    </li>
  );
}
