import { ExternalLink, FileText, Megaphone, Plus, Trash2 } from "lucide-react";
import { Fragment } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";

import {
  ActionButton,
  Button,
  Chip,
  Confirm,
  EmptyState,
  FilterBar,
  FilterGroup,
  FilterMenu,
  FilterOption,
  IconButton,
  InlineNotice,
  SectionHeader,
  Segmented,
  TagMenu,
  LoadingNote,
  TAB_TRACK_CLASS,
  tabClassName,
} from "@/components/ui";
import { SECTIONS } from "@/app/sections";
import { Slot } from "@/app/Slot";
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
  useRefreshSourceTypes,
  useSourceTypes,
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
/** Источник, публикации которого делятся на типы: фильм, книга, игра */
const TYPED_SOURCE: SourceKind = "tracker";
/** Вид типа источника; совпадает с SourceType в services/publications/schema/publication.py */
const SOURCE_TYPE_PATTERN = /^[a-z][a-z0-9_]{0,49}$/;
const STATUS_OPTIONS = keysOf(LIST_TABS).map((key) => ({
  value: key,
  label: LIST_TABS[key].label,
}));

function isSourceKind(value: string | null): value is SourceKind {
  return value !== null && (SOURCE_KINDS as ReadonlyArray<string>).includes(value);
}

/**
 * Список заготовок, постов в работе и выложенных; вкладка, источник, его тип и тег хранятся в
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
  // Типы есть только у позиций трекера: без отбора «Из трекера» тип из адреса не действует
  const typeParam = params.get("type") ?? "";
  const sourceType =
    source === TYPED_SOURCE && SOURCE_TYPE_PATTERN.test(typeParam) ? typeParam : undefined;
  const tag = params.get("tag") || undefined;
  const choose = (changes: Record<string, string | undefined>) => {
    const next = Object.entries({ tab, kind, source, type: sourceType, tag, ...changes }).filter(
      (entry): entry is [string, string] => Boolean(entry[1]),
    );
    setParams(next, { replace: true });
  };
  const resetFilter = () => choose({ source: undefined, type: undefined, tag: undefined });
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
          <ActionButton
            variant="primary"
            icon={Plus}
            label="Новая заготовка"
            disabled={create.isPending}
            onClick={() => ignoreHandled(createDraft())}
          />
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        <div className="mx-auto flex max-w-4xl flex-col gap-4 px-4 py-6 md:px-8">
          <nav aria-label="Вид" className={cn(TAB_TRACK_CLASS, "self-start")}>
            {PUBLICATION_KINDS.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={kind === key}
                onClick={() => choose({ kind: key })}
                className={tabClassName(kind === key)}
              >
                {KIND_LABELS[key]}
              </button>
            ))}
          </nav>
          <FilterBar
            active={Boolean(source ?? tag)}
            onReset={resetFilter}
            lead={
              <Segmented
                label="Статус"
                value={tab}
                options={STATUS_OPTIONS}
                onChange={(next) => choose({ tab: next })}
              />
            }
          >
            <SourceFilter
              source={source}
              sourceType={sourceType}
              onChoose={(next, type) => choose({ source: next, type })}
            />
            <TagFilter tag={tag} onChoose={(next) => choose({ tag: next })} />
          </FilterBar>
          <PublicationList
            tab={tab}
            filter={{ statuses: LIST_TABS[tab].statuses, kind, source, sourceType, tag }}
            onTag={(next) => choose({ tag: next })}
            onResetFilter={resetFilter}
            onCreate={() => ignoreHandled(createDraft())}
          />
        </div>
      </div>
    </div>
  );
}

/** Текст пустого списка называет только те отборы, что выбраны */
function emptyFilterText({ source, sourceType, tag }: PublicationFilter): string {
  const chosen = sourceType ? "По выбранному типу источника" : "По выбранному источнику";
  if (source && tag) {
    return `${chosen} с тегом #${tag} публикаций нет.`;
  }
  return tag ? `С тегом #${tag} публикаций нет.` : `${chosen} публикаций нет.`;
}

interface SourceFilterProps {
  readonly source: SourceKind | undefined;
  readonly sourceType: string | undefined;
  readonly onChoose: (source: SourceKind | undefined, type?: string) => void;
}

/**
 * Отбор по источнику и его типу. Названия типов знает раздел-источник, он их и рисует;
 * выбор типа сразу отбирает и по источнику
 */
function SourceFilter({ source, sourceType, onChoose }: SourceFilterProps) {
  const { data: known = [] } = useSourceTypes();
  const refresh = useRefreshSourceTypes();
  const typeName = (
    <Slot name="publicationTypeName" props={{ selected: sourceType ?? "", refresh }} />
  );
  return (
    <FilterMenu
      label="Источник"
      choice={`${source ?? ""}:${sourceType ?? ""}`}
      chosen={
        source ? (
          <>
            {sourceType ? null : SOURCE_LABELS[source]}
            {/* Без выбранного типа имя пустое, но раздел-источник сверяет типы постов */}
            {source === TYPED_SOURCE ? typeName : null}
          </>
        ) : null
      }
    >
      <FilterGroup label="Источник">
        <FilterOption selected={!source} onSelect={() => onChoose(undefined)}>
          Все источники
        </FilterOption>
        {SOURCE_KINDS.map((key) => (
          <Fragment key={key}>
            <FilterOption
              selected={source === key && !sourceType}
              partial={source === key && Boolean(sourceType)}
              onSelect={() => onChoose(key)}
            >
              {SOURCE_LABELS[key]}
            </FilterOption>
            {key === TYPED_SOURCE ? (
              <Slot
                name="publicationTypeFilter"
                props={{
                  types: known.map(({ name }) => name),
                  selected: sourceType,
                  onChoose: (type) => onChoose(TYPED_SOURCE, type),
                  refresh,
                }}
              />
            ) : null}
          </Fragment>
        ))}
      </FilterGroup>
    </FilterMenu>
  );
}

/** Отбор по тегу */
function TagFilter({
  tag,
  onChoose,
}: {
  readonly tag: string | undefined;
  readonly onChoose: (tag: string | undefined) => void;
}) {
  const { data: known = [] } = usePublicationTags();
  // Выбранный тег виден, даже если его уже сняли со всех публикаций
  const tags = tag && !known.some(({ name }) => name === tag) ? [{ name: tag }, ...known] : known;
  return (
    <TagMenu
      tags={tags}
      selected={tag}
      renderTag={({ name }, selected) => (
        <Chip pressed={selected} onClick={() => onChoose(selected ? undefined : name)}>
          #{name}
        </Chip>
      )}
    />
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
    return <LoadingNote />;
  }
  if (isError) {
    return <InlineNotice>Не удалось загрузить публикации: {error.message}</InlineNotice>;
  }
  if (!publications.length && filtered) {
    return (
      <EmptyState icon={Megaphone} action={<Button onClick={onResetFilter}>Сбросить отбор</Button>}>
        {emptyFilterText(filter)}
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
  const groups = groupBySource(publications);
  return (
    <>
      {groups.map((group) => (
        <section
          key={group.kind}
          aria-label={SOURCE_LABELS[group.kind]}
          className="flex flex-col gap-2"
        >
          <h2 className="text-sm font-medium text-muted">
            {/* Пока загружено не всё, число — нижняя граница */}
            {SOURCE_LABELS[group.kind]} · {group.publications.length}
            {hasNextPage ? "+" : ""}
          </h2>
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
      className="group flex flex-wrap gap-3 rounded-xl border border-line bg-panel p-3 sm:flex-nowrap shadow-sm shadow-black/20 transition-colors hover:border-section-notes/50"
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
                "shrink-0 rounded-full px-2 py-0.5 text-[11px]",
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
      {/* На телефоне источник и теги уходят под текст, чтобы название не сжималось */}
      <div className="order-last flex w-full items-center justify-between gap-1 empty:hidden sm:order-none sm:w-auto sm:shrink-0 sm:flex-col sm:items-end sm:justify-start sm:self-start">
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
          <ul
            aria-label={`Теги: ${title}`}
            className="flex flex-wrap gap-1 sm:max-w-48 sm:justify-end"
          >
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
