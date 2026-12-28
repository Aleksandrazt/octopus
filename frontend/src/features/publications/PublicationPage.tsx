import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, FileQuestion, Save, Send } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router";
import { z } from "zod";

import { HttpError } from "@/api/http";
import { SECTIONS } from "@/app/sections";
import { WritingTabs } from "@/components/layout/WritingTabs";
import {
  ActionButton,
  IconButton,
  iconButtonClassName,
  PageHeader,
  SaveState,
  SectionHeader,
  StatePanel,
  TabLink,
  LoadingNote,
} from "@/components/ui";
import { isOneOf, keysOf } from "@/lib/choices";
import { cn } from "@/lib/cn";
import { useAutosave, useLeaveWarning } from "@/lib/autosave";
import { useStoredFlag } from "@/lib/useStoredFlag";
import { ignoreHandled } from "@/lib/promises";

import { publicationsApi, type Publication } from "./api";
import { useDiscardBlankDraft } from "./blankDraft";
import { publicationKeys, usePublication, useSaveVersion, useUpdatePublication } from "./hooks";
import { IllustrationsTab } from "./IllustrationsTab";
import { editablePlan, samePlan, savablePlan, type EditablePlanPoint } from "./plan";
import { PlanPanel } from "./PlanPanel";
import { PublicationMeta } from "./PublicationMeta";
import { STATUS_LABELS, STATUS_TONES } from "./options";
import { PublishDialog } from "./PublishDialog";
import { QuotesTab } from "./QuotesTab";
import { htmlToPlain } from "./text";
import { TextEditor } from "./TextEditor";
import { useReturnRefresh } from "./useReturnRefresh";
import { VersionsTab } from "./VersionsTab";
import { KindSelect, PublishedBar, StatusSelect } from "./PublicationControls";

/** Ключ localStorage: развёрнут ли план; по умолчанию открыт, в него подглядывают по ходу */
const PLAN_PANEL_KEY = "octopus.publications.planPanelOpen";
const PUBLICATION_NOT_FOUND = "Публикация не найдена";
const NOT_FOUND_STATUS = 404;
const PUBLICATION_ID = z.uuid();
const TAB_PARAM = "tab";
const DEFAULT_TAB = "text";

/** Вкладки публикации; открытая хранится в адресе */
const TAB_LABELS = {
  text: () => "Текст",
  images: ({ illustrations }: Publication) => `Картинки (${illustrations.length})`,
  quotes: ({ quotes }: Publication) => `Цитаты (${quotes.length})`,
  versions: () => "Версии",
} as const;
type PublicationTab = keyof typeof TAB_LABELS;
const TABS = keysOf(TAB_LABELS);

/** Похож ли кусок адреса на идентификатор публикации */
function isPublicationId(value: string): boolean {
  return PUBLICATION_ID.safeParse(value).success;
}

/** Публикации нет: удалена или адрес набран с ошибкой */
function isNotFound(error: Error): boolean {
  return error instanceof HttpError && error.status === NOT_FOUND_STATUS;
}

/** Открытая публикация: редактор, картинки, цитаты, версии и план */
export function PublicationPage() {
  const { publicationId = "" } = useParams();
  // Адрес вида /publications/notes — не публикация: на сервер его не отправляем
  return isPublicationId(publicationId) ? (
    <LoadedPublication publicationId={publicationId} />
  ) : (
    <PublicationProblem title={PUBLICATION_NOT_FOUND} />
  );
}

function LoadedPublication({ publicationId }: { readonly publicationId: string }) {
  const query = usePublication(publicationId);

  if (query.isPending) {
    return <LoadingNote className="p-8" />;
  }
  if (query.isError) {
    return isNotFound(query.error) ? (
      <PublicationProblem title={PUBLICATION_NOT_FOUND} />
    ) : (
      <PublicationProblem title="Не удалось открыть публикацию">
        {query.error.message}
      </PublicationProblem>
    );
  }
  return <Workspace key={publicationId} publication={query.data} />;
}

/** Ошибка открытия под обычной шапкой раздела, чтобы вкладки и путь назад оставались */
function PublicationProblem({
  title,
  children,
}: {
  readonly title: string;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col">
      <SectionHeader section={SECTIONS.notes} tabs={<WritingTabs />} />
      <StatePanel
        icon={FileQuestion}
        tone="error"
        title={title}
        action={
          <Link to="/publications" className="text-sm text-accent hover:underline">
            К списку публикаций
          </Link>
        }
      >
        {children}
      </StatePanel>
    </div>
  );
}

function Workspace({ publication }: { readonly publication: Publication }) {
  const queryClient = useQueryClient();
  const update = useUpdatePublication(publication.id);
  const [title, setTitle] = useState(publication.title ?? "");
  const [text, setText] = useState(publication.text);
  const [publishing, setPublishing] = useState(false);
  // Начальный план — тот же массив, что в состоянии: иначе автосохранение сочтёт его изменённым
  const [initialPlan] = useState(() => editablePlan(publication.plan));
  const [plan, setPlan] = useState(initialPlan);
  const [planOpen, togglePlan] = useStoredFlag(PLAN_PANEL_KEY, true);
  useDiscardBlankDraft(publication, { title, text, plan });

  const saveTitle = useCallback(
    (value: string) => update.mutateAsync({ title: value.trim() || null }),
    [update],
  );
  const saveText = useCallback((value: string) => update.mutateAsync({ text: value }), [update]);
  const titleSave = useAutosave(title, publication.title ?? "", saveTitle);
  const textSave = useAutosave(text, publication.text, saveText);
  const savePlan = useCallback(
    (value: ReadonlyArray<EditablePlanPoint>) => update.mutateAsync({ plan: savablePlan(value) }),
    [update],
  );
  const planSave = useAutosave(plan, initialPlan, savePlan);

  /** Перед версией и публикацией сервер должен знать последний текст */
  const flush = useCallback(async () => {
    await Promise.all([titleSave.flush(), textSave.flush(), planSave.flush()]);
  }, [titleSave, textSave, planSave]);

  const failed = titleSave.failed || textSave.failed || planSave.failed;
  const dirty = titleSave.dirty || textSave.dirty || planSave.dirty;
  useLeaveWarning(dirty || failed);

  /** Прочитать публикацию с сервера мимо кэша */
  const readFresh = useCallback(
    () =>
      queryClient.fetchQuery({
        queryKey: publicationKeys.detail(publication.id),
        queryFn: ({ signal }) => publicationsApi.get(publication.id, signal),
        staleTime: 0,
      }),
    [queryClient, publication.id],
  );

  /** План с сервера: свой список в редакторе иначе затёр бы новые пункты при сохранении */
  const acceptPlan = (fresh: Publication) => {
    if (!samePlan(fresh.plan, savablePlan(plan))) {
      const freshPlan = editablePlan(fresh.plan);
      planSave.accept(freshPlan);
      setPlan(freshPlan);
    }
  };

  /** Источник дополнил публикацию: картинки, цитаты и план берутся с сервера */
  const refresh = async () => {
    acceptPlan(await readFresh());
    await queryClient.invalidateQueries({ queryKey: publicationKeys.lists() });
  };

  /**
   * Действие, которое меняет текст на сервере (возврат версии): редактор
   * закрыт для ввода, пока оно идёт, а потом показывает текст с сервера
   */
  const [textLocked, setTextLocked] = useState(false);
  const changeText = useCallback(
    async (action: () => Promise<void>) => {
      setTextLocked(true);
      try {
        await flush();
        await action();
        const fresh = await readFresh();
        textSave.accept(fresh.text);
        setText(fresh.text);
      } finally {
        setTextLocked(false);
      }
    },
    [flush, readFresh, textSave],
  );

  useReturnRefresh(publication.id, {
    content: { title, text, plan },
    busy: dirty || textLocked,
    onFresh: (fresh) => {
      const freshTitle = fresh.title ?? "";
      if (freshTitle !== title.trim()) {
        titleSave.accept(freshTitle);
        setTitle(freshTitle);
      }
      if (fresh.text !== text) {
        textSave.accept(fresh.text);
        setText(fresh.text);
      }
      acceptPlan(fresh);
    },
  });

  const version = useSaveVersion(publication.id);
  const saveVersion = async () => {
    await flush();
    await version.mutateAsync();
  };

  const tabParam = useSearchParams()[0].get(TAB_PARAM);
  const tab = tabParam && isOneOf(TABS, tabParam) ? tabParam : DEFAULT_TAB;
  // Другая вкладка открывается с начала, а не с места, до которого домотали текст
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [tab]);

  const contents: Readonly<Record<PublicationTab, () => ReactNode>> = {
    text: () => (
      <div className="flex flex-col gap-2">
        <TextEditor value={text} onChange={setText} readOnly={textLocked} />
        <TextStats text={htmlToPlain(text)} />
      </div>
    ),
    images: () => <IllustrationsTab publication={publication} />,
    quotes: () => <QuotesTab publication={publication} />,
    versions: () => (
      <VersionsTab publicationId={publication.id} currentText={text} changeText={changeText} />
    ),
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader>
        <Link
          to="/publications"
          aria-label="К списку публикаций"
          className={iconButtonClassName({})}
        >
          <ArrowLeft className="size-4" />
        </Link>
        {/* На узком экране статус виден в списке справа: метка уступает место кнопкам */}
        <span
          className={cn(
            "hidden shrink-0 rounded px-1.5 py-0.5 text-[11px] whitespace-nowrap sm:inline",
            STATUS_TONES[publication.status],
          )}
        >
          {STATUS_LABELS[publication.status]}
        </span>
        <SaveState
          saving={update.isPending}
          failed={failed}
          dirty={dirty}
          onRetry={() => ignoreHandled(flush())}
        />
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <KindSelect publication={publication} />
          <StatusSelect publication={publication} />
          {publication.status !== "published" ? (
            <ActionButton
              variant="primary"
              icon={Send}
              label="Выложено"
              onClick={() => setPublishing(true)}
            />
          ) : null}
        </div>
      </PageHeader>
      {/* Вне прокрутки: из середины длинного текста видно и вкладки, и сохранение версии */}
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-4 md:px-8">
        <PublicationTabs publication={publication} active={tab} />
        <IconButton
          label="Сохранить версию"
          className="ml-auto shrink-0"
          disabled={version.isPending || textLocked}
          onClick={() => ignoreHandled(saveVersion())}
        >
          <Save className="size-4" />
        </IconButton>
      </div>
      {/* Место под полосу прокрутки занято всегда: короткие «Версии» и длинный «Текст»
          не сдвигают план вбок, когда полоса появляется и пропадает */}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        <div
          className={cn(
            "mx-auto grid max-w-[1600px] gap-6 px-4 py-6 md:px-8",
            planOpen ? "lg:grid-cols-[minmax(0,1fr)_320px]" : "lg:grid-cols-[minmax(0,1fr)_auto]",
          )}
        >
          <div className="flex min-w-0 flex-col gap-4">
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Название поста"
              aria-label="Название"
              maxLength={200}
              className="w-full bg-transparent text-2xl font-semibold outline-none placeholder:text-faint"
            />
            <PublicationMeta publication={publication} flush={flush} refresh={refresh} />
            {publication.status === "published" ? <PublishedBar publication={publication} /> : null}
            {contents[tab]()}
          </div>
          {/* План рядом с текстом и не уезжают при прокрутке длинного поста */}
          <div className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-0 lg:max-h-[calc(100dvh-9rem)] lg:self-start lg:overflow-y-auto">
            <PlanPanel plan={plan} onChange={setPlan} open={planOpen} onToggle={togglePlan} />
          </div>
        </div>
      </div>
      {publishing ? (
        <PublishDialog
          publication={publication}
          flush={flush}
          onClose={() => setPublishing(false)}
        />
      ) : null}
    </div>
  );
}

/** Вкладки-ссылки: любую можно открыть в новой вкладке браузера */
function PublicationTabs({
  publication,
  active,
}: {
  readonly publication: Publication;
  readonly active: PublicationTab;
}) {
  // Состояние истории хранит отметку новой заготовки: без неё пустая заготовка не удалится
  const { state } = useLocation();
  return (
    <nav
      aria-label="Разделы публикации"
      className="scroll-strip flex min-w-0 gap-1 overflow-y-hidden"
    >
      {TABS.map((tab) => (
        <TabLink
          key={tab}
          to={{ search: tab === DEFAULT_TAB ? "" : `?${TAB_PARAM}=${tab}` }}
          state={state}
          active={tab === active}
        >
          {TAB_LABELS[tab](publication)}
        </TabLink>
      ))}
    </nav>
  );
}

/** Объём текста без разметки, как счётчик в документах; ограничения на длину нет */
function TextStats({ text }: { readonly text: string }) {
  const words = text.split(/\s+/).filter(Boolean).length;
  return (
    <p className="text-xs text-faint">
      {words} {plural(words, "слово", "слова", "слов")} · {text.length} симв.
    </p>
  );
}

const PLURAL_RULES = new Intl.PluralRules("ru");

function plural(count: number, one: string, few: string, many: string): string {
  const forms: Partial<Record<Intl.LDMLPluralRule, string>> = { one, few, many };
  return forms[PLURAL_RULES.select(count)] ?? many;
}
