import { ExternalLink, FileText, Megaphone, Plus, Trash2 } from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router";

import {
  Button,
  Chip,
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

import {
  illustrationSrc,
  PUBLICATION_KINDS,
  SOURCE_KINDS,
  type Publication,
  type PublicationFilter,
  type PublicationKind,
  type SourceKind,
} from "./api";
import { FRESH_DRAFT_STATE } from "./blankDraft";
import {
  useCreatePublication,
  useDeletePublication,
  usePublicationList,
  usePublicationTags,
} from "./hooks";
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
import { groupBySource } from "./grouping";
import { publicationSource, SOURCE_LABELS } from "./sources";
import { htmlToPlain } from "./text";

const PREVIEW_LENGTH = 220;
/** Сколько тегов показывать в отборе: частые первыми, остальные находятся по ссылкам в карточках */
const TAG_FILTER_LIMIT = 30;

function isSourceKind(value: string | null): value is SourceKind {
  return value !== null && (SOURCE_KINDS as ReadonlyArray<string>).includes(value);
}

/**
 * Список заготовок, постов в работе и выложенных; вкладка, источник и тег хранятся в
 * адресе. Без отбора по источнику публикации разложены по группам источников
 */
export function PublicationsPage() {
  const [params, setParams] = useSearchParams();
  const tabParam = params.get("tab");
  const tab: ListTab = isListTab(tabParam) ? tabParam : DEFAULT_TAB;
  const kindParam = params.get("kind");
  const kind: PublicationKind = isPublicationKind(kindParam) ? kindParam : DEFAULT_KIND;
  const sourceParam = params.get("source");
  const source = isSourceKind(sourceParam) ? sourceParam : undefined;
  const tag = params.get("tag") || undefined;
  const choose = (changes: Record<string, string | undefined>) => {
    const next = Object.entries({ tab, kind, source, tag, ...changes }).filter(
      (entry): entry is [string, string] => Boolean(entry[1]),
    );
    setParams(next, { replace: true });
  };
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
          <SourceFilter source={source} onChoose={(next) => choose({ source: next })} />
          <TagFilter tag={tag} onChoose={(next) => choose({ tag: next })} />
          <PublicationList
            tab={tab}
            filter={{ statuses: LIST_TABS[tab].statuses, kind, source, tag }}
            onTag={(next) => choose({ tag: next })}
            onResetFilter={() => choose({ source: undefined, tag: undefined })}
            onCreate={() => ignoreHandled(createDraft())}
          />
        </div>
      </div>
    </div>
  );
}

/** Отбор по источнику: из трекера, из заметок или свои заготовки */
function SourceFilter({
  source,
  onChoose,
}: {
  readonly source: SourceKind | undefined;
  readonly onChoose: (source: SourceKind | undefined) => void;
}) {
  return (
    <div role="group" aria-label="Источник" className="flex flex-wrap gap-1">
      <Chip size="md" pressed={!source} onClick={() => onChoose(undefined)}>
        Все источники
      </Chip>
      {SOURCE_KINDS.map((key) => (
        <Chip key={key} size="md" pressed={source === key} onClick={() => onChoose(key)}>
          {SOURCE_LABELS[key]}
        </Chip>
      ))}
    </div>
  );
}

/** Отбор по тегу; без тегов у публикаций строки нет */
function TagFilter({
  tag,
  onChoose,
}: {
  readonly tag: string | undefined;
  readonly onChoose: (tag: string | undefined) => void;
}) {
  const { data: known = [] } = usePublicationTags();
  const shown = known.slice(0, TAG_FILTER_LIMIT).map(({ name }) => name);
  // Выбранный тег виден, даже если он редкий или его уже сняли со всех публикаций
  const names = tag && !shown.includes(tag) ? [tag, ...shown] : shown;
  if (!names.length) {
    return null;
  }
  return (
    <div role="group" aria-label="Теги" className="flex flex-wrap gap-1">
      {names.map((name) => (
        <Chip
          key={name}
          pressed={tag === name}
          onClick={() => onChoose(tag === name ? undefined : name)}
        >
          #{name}
        </Chip>
      ))}
    </div>
  );
}

function PublicationList({
  tab,
  filter,
  onTag,
  onResetFilter,
  onCreate,
}: {
  readonly tab: ListTab;
  readonly filter: PublicationFilter;
  readonly onTag: (tag: string) => void;
  readonly onResetFilter: () => void;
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
  } = usePublicationList(filter);
  const filtered = Boolean(filter.source || filter.tag);

  if (isPending) {
    return <p className="text-muted">Загрузка…</p>;
  }
  if (isError) {
    return <InlineNotice>Не удалось загрузить публикации: {error.message}</InlineNotice>;
  }
  if (!publications.length && filtered) {
    return (
      <EmptyState icon={Megaphone} action={<Button onClick={onResetFilter}>Сбросить отбор</Button>}>
        По выбранному источнику и тегу публикаций нет.
      </EmptyState>
    );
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
        {filter.kind === "fiction"
          ? "Здесь пусто. Начни новый текст: рассказ, зарисовку или главу."
          : "Здесь пусто. Начни заготовку вручную или создай её из трекера, когда отметишь просмотренное."}
      </EmptyState>
    );
  }
  // Отобранные по источнику уже из одной группы: заголовок над ними не нужен
  const groups = filter.source
    ? [{ kind: filter.source, publications }]
    : groupBySource(publications);
  return (
    <>
      {groups.map((group) => (
        <section
          key={group.kind}
          aria-label={SOURCE_LABELS[group.kind]}
          className="flex flex-col gap-2"
        >
          {filter.source ? null : (
            <h2 className="text-sm font-medium text-muted">
              {/* Пока загружено не всё, число — нижняя граница */}
              {SOURCE_LABELS[group.kind]} · {group.publications.length}
              {hasNextPage ? "+" : ""}
            </h2>
          )}
          <ul className="flex flex-col gap-2">
            {group.publications.map((publication) => (
              <PublicationRow key={publication.id} publication={publication} onTag={onTag} />
            ))}
          </ul>
        </section>
      ))}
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

function PublicationRow({
  publication,
  onTag,
}: {
  readonly publication: Publication;
  readonly onTag: (tag: string) => void;
}) {
  const remove = useDeletePublication();
  const source = publicationSource(publication.sourceKey);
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
      <div className="flex shrink-0 flex-col items-end gap-1 self-start">
        {source.href ? (
          <Link
            to={source.href}
            title={`Источник: ${SOURCE_LABELS[source.kind].toLowerCase()}`}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-accent hover:bg-raised"
          >
            <ExternalLink className="size-3" />
            Источник
          </Link>
        ) : null}
        {publication.tags.length ? (
          <ul aria-label={`Теги: ${title}`} className="flex max-w-48 flex-wrap justify-end gap-1">
            {publication.tags.map((name) => (
              <li key={name}>
                <button
                  type="button"
                  onClick={() => onTag(name)}
                  className="rounded-full bg-section-notes/15 px-2 py-0.5 text-[11px] text-ink hover:bg-section-notes/30"
                >
                  #{name}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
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
