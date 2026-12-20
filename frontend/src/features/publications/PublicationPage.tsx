import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, FileQuestion, Send } from "lucide-react";
import { Tabs } from "radix-ui";
import { useCallback, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { z } from "zod";

import { HttpError } from "@/api/http";
import { SECTIONS } from "@/app/sections";
import { WritingTabs } from "@/components/layout/WritingTabs";
import {
  Button,
  iconButtonClassName,
  PageHeader,
  SaveState,
  SectionHeader,
  StatePanel,
} from "@/components/ui";
import { cn } from "@/lib/cn";
import { useAutosave, useLeaveWarning } from "@/lib/autosave";
import { useStoredFlag } from "@/lib/useStoredFlag";
import { ignoreHandled } from "@/lib/promises";

import { publicationsApi, type Publication } from "./api";
import { useDiscardBlankDraft } from "./blankDraft";
import { publicationKeys, usePublication, useUpdatePublication } from "./hooks";
import { IllustrationsTab } from "./IllustrationsTab";
import { editablePlan, savablePlan, type EditablePlanPoint } from "./plan";
import { PlanPanel } from "./PlanPanel";
import { PublicationMeta } from "./PublicationMeta";
import { STATUS_LABELS, STATUS_TONES } from "./options";
import { PublishDialog } from "./PublishDialog";
import { QuotesTab } from "./QuotesTab";
import { htmlToPlain } from "./text";
import { TextEditor } from "./TextEditor";
import { VersionsTab } from "./VersionsTab";
import { KindSelect, PublishedBar, StatusSelect } from "./PublicationControls";

/** Ключ localStorage: развёрнут ли план; по умолчанию открыт, в него подглядывают по ходу */
const PLAN_PANEL_KEY = "octopus.publications.planPanelOpen";
const PUBLICATION_NOT_FOUND = "Публикация не найдена";
const NOT_FOUND_STATUS = 404;
const PUBLICATION_ID = z.uuid();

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
    return <p className="p-8 text-muted">Загрузка…</p>;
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
        const fresh = await queryClient.fetchQuery({
          queryKey: publicationKeys.detail(publication.id),
          queryFn: ({ signal }) => publicationsApi.get(publication.id, signal),
          staleTime: 0,
        });
        textSave.accept(fresh.text);
        setText(fresh.text);
      } finally {
        setTextLocked(false);
      }
    },
    [flush, queryClient, publication.id, textSave],
  );

  const plain = htmlToPlain(text);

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
            <Button variant="primary" aria-label="Выложено" onClick={() => setPublishing(true)}>
              <Send className="size-4" />
              <span className="hidden sm:inline">Выложено</span>
            </Button>
          ) : null}
        </div>
      </PageHeader>
      {/* Место под полосу прокрутки занято всегда: короткие «Версии» и длинный «Текст»
          не сдвигают план вбок, когда полоса появляется и пропадает */}
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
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
            <PublicationMeta publication={publication} />
            {publication.status === "published" ? <PublishedBar publication={publication} /> : null}
            <Tabs.Root defaultValue="text" className="flex flex-col gap-3">
              <Tabs.List
                aria-label="Разделы публикации"
                className="flex gap-1 border-b border-line"
              >
                <TabTrigger value="text">Текст</TabTrigger>
                <TabTrigger value="images">
                  Картинки ({publication.illustrations.length})
                </TabTrigger>
                <TabTrigger value="quotes">Цитаты ({publication.quotes.length})</TabTrigger>
                <TabTrigger value="versions">Версии</TabTrigger>
              </Tabs.List>
              <Tabs.Content value="text" className="flex flex-col gap-2">
                <TextEditor value={text} onChange={setText} readOnly={textLocked} />
                <TextStats text={plain} />
              </Tabs.Content>
              <Tabs.Content value="images">
                <IllustrationsTab publication={publication} />
              </Tabs.Content>
              <Tabs.Content value="quotes">
                <QuotesTab publication={publication} />
              </Tabs.Content>
              <Tabs.Content value="versions">
                <VersionsTab
                  publicationId={publication.id}
                  currentText={text}
                  flush={flush}
                  changeText={changeText}
                />
              </Tabs.Content>
            </Tabs.Root>
          </div>
          {/* План рядом с текстом и не уезжают при прокрутке длинного поста */}
          <div className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-0 lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-y-auto">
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

function TabTrigger({ value, children }: { readonly value: string; readonly children: ReactNode }) {
  return (
    <Tabs.Trigger
      value={value}
      className="-mb-px border-b-2 border-transparent px-3 py-2 text-sm text-muted hover:text-ink data-[state=active]:border-section-notes data-[state=active]:text-ink"
    >
      {children}
    </Tabs.Trigger>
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
