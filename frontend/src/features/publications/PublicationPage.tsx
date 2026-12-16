import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, BookHeart, BookPlus, ExternalLink, Send } from "lucide-react";
import { Tabs } from "radix-ui";
import { useCallback, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";

import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Field";
import { SaveState } from "@/components/ui/SaveState";
import { cn } from "@/lib/cn";
import { useAutosave, useLeaveWarning } from "@/lib/autosave";
import { useStoredFlag } from "@/lib/useStoredFlag";

import { AIPanel } from "./AIPanel";
import { publicationsApi, type EditableStatus, type Publication } from "./api";
import {
  publicationKeys,
  useAddToDiary,
  usePublication,
  usePublicationsDiaryConnected,
  useUpdatePublication,
} from "./hooks";
import { IllustrationsTab } from "./IllustrationsTab";
import { editablePlan, savablePlan, type EditablePlanPoint } from "./plan";
import { PlanPanel } from "./PlanPanel";
import { localIsoDate, STATUS_LABELS, STATUS_TONES } from "./options";
import { PublishDialog } from "./PublishDialog";
import { QuotesTab } from "./QuotesTab";
import { htmlToPlain } from "./text";
import { TextEditor } from "./TextEditor";
import { VersionsTab } from "./VersionsTab";

/** Ключ localStorage: развёрнута ли панель агента; по умолчанию свёрнута, чтобы не мешать тексту */
const AGENT_PANEL_KEY = "conductor.publications.agentPanelOpen";
/** Ключ localStorage: развёрнут ли план; по умолчанию открыт, в него подглядывают по ходу */
const PLAN_PANEL_KEY = "conductor.publications.planPanelOpen";

/** Открытая публикация: редактор, картинки, цитаты, версии и AI-проверка */
export function PublicationPage() {
  const { publicationId = "" } = useParams();
  const query = usePublication(publicationId);

  if (query.isPending) {
    return <p className="p-8 text-muted">Загрузка…</p>;
  }
  if (query.isError) {
    return (
      <div className="flex flex-col items-start gap-3 p-8">
        <p role="alert" className="text-red-300">
          Не удалось открыть публикацию: {query.error.message}
        </p>
        <Link to="/publications" className="text-sm text-accent hover:underline">
          К списку публикаций
        </Link>
      </div>
    );
  }
  return <Workspace key={publicationId} publication={query.data} />;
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
  const [agentOpen, toggleAgent] = useStoredFlag(AGENT_PANEL_KEY, false);
  const [planOpen, togglePlan] = useStoredFlag(PLAN_PANEL_KEY, true);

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

  /** Перед вычиткой, версией и публикацией сервер должен знать последний текст */
  const flush = useCallback(async () => {
    await Promise.all([titleSave.flush(), textSave.flush(), planSave.flush()]);
  }, [titleSave, textSave, planSave]);

  const failed = titleSave.failed || textSave.failed || planSave.failed;
  const dirty = titleSave.dirty || textSave.dirty || planSave.dirty;
  useLeaveWarning(dirty || failed);

  /**
   * Действие, которое меняет текст на сервере (вычитка, возврат версии): редактор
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
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
        <Link
          to="/publications"
          aria-label="К списку публикаций"
          className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-ink"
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
          onRetry={() => void flush().catch(() => undefined)}
        />
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <StatusSelect publication={publication} />
          {publication.status !== "published" ? (
            <Button variant="primary" aria-label="Выложено" onClick={() => setPublishing(true)}>
              <Send className="size-4" />
              <span className="hidden sm:inline">Выложено</span>
            </Button>
          ) : null}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div
          className={cn(
            "mx-auto grid max-w-[1600px] gap-6 px-4 py-6 md:px-8",
            agentOpen || planOpen
              ? "lg:grid-cols-[minmax(0,1fr)_320px]"
              : "lg:grid-cols-[minmax(0,1fr)_auto]",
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
          {/* План и агент рядом с текстом и не уезжают при прокрутке длинного поста */}
          <div className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-0 lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-y-auto">
            <PlanPanel plan={plan} onChange={setPlan} open={planOpen} onToggle={togglePlan} />
            <AIPanel
              publicationId={publication.id}
              flush={flush}
              changeText={changeText}
              open={agentOpen}
              onToggle={toggleAgent}
            />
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
      className="-mb-px border-b-2 border-transparent px-3 py-2 text-sm text-muted hover:text-ink data-[state=active]:border-amber-400 data-[state=active]:text-ink"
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

const EDITABLE_STATUSES: ReadonlyArray<EditableStatus> = ["draft", "in_progress"];

function StatusSelect({ publication }: { readonly publication: Publication }) {
  const update = useUpdatePublication(publication.id);
  return (
    <Select
      aria-label="Статус"
      className="w-auto"
      value={publication.status}
      disabled={update.isPending}
      onChange={(event) => update.mutate({ status: event.target.value as EditableStatus })}
    >
      {EDITABLE_STATUSES.map((status) => (
        <option key={status} value={status}>
          {STATUS_LABELS[status]}
        </option>
      ))}
      {publication.status === "published" ? (
        <option value="published" disabled>
          {STATUS_LABELS.published}
        </option>
      ) : null}
    </Select>
  );
}

/** Выложенный пост: ссылка на него и запись в дневнике */
function PublishedBar({ publication }: { readonly publication: Publication }) {
  const update = useUpdatePublication(publication.id);
  const addToDiary = useAddToDiary(publication.id);
  const diaryConnected = usePublicationsDiaryConnected();
  const [postUrl, setPostUrl] = useState(publication.postUrl ?? "");
  const diaryDate = publication.publishedAt ? localIsoDate(publication.publishedAt) : null;

  const saveUrl = () => {
    const next = postUrl.trim() || null;
    if (next !== publication.postUrl) {
      update.mutate({ postUrl: next });
    }
  };

  return (
    <section
      aria-label="Пост выложен"
      className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-sm"
    >
      <span className="text-emerald-200">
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
      {publication.postUrl ? (
        <a
          href={publication.postUrl}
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
          to={`/diary/day/${diaryDate}`}
          className="inline-flex items-center gap-1 text-rose-300 hover:underline"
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
