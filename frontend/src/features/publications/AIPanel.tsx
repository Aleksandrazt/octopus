import { useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  LoaderCircle,
  MessageSquareText,
  PanelRightClose,
  PanelRightOpen,
  SpellCheck,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

import { publicationsApi, type AIProvider, type ProviderInfo, type Review } from "./api";
import { publicationKeys, useProviders, useRequestReview, useReviews } from "./hooks";
import { formatDateTime, PROVIDER_NAMES } from "./options";

const PROVIDER_STORAGE_KEY = "publications.ai-provider";

interface AIPanelProps {
  readonly publicationId: string;
  /** Дожать несохранённый текст перед отправкой агенту */
  readonly flush: () => Promise<void>;
  /** Выполнить действие, меняющее текст на сервере, с закрытым редактором */
  readonly changeText: (action: () => Promise<void>) => Promise<void>;
  /** Панель развёрнута; свёрнутая оставляет редактору всю ширину */
  readonly open: boolean;
  readonly onToggle: () => void;
}

function storedProvider(): AIProvider | null {
  const value = localStorage.getItem(PROVIDER_STORAGE_KEY);
  return value === "openai" || value === "deepseek" ? value : null;
}

/** Выбранный агент: сохранённый, если у него есть ключ, иначе первый с ключом */
function pickProvider(
  providers: ReadonlyArray<ProviderInfo>,
  chosen: AIProvider | null,
): AIProvider | null {
  const configured = providers.filter((item) => item.configured);
  return (
    configured.find((item) => item.provider === chosen)?.provider ?? configured[0]?.provider ?? null
  );
}

/** Агент для вычитки и рецензии: ответы приходят сюда, вычитка меняет текст в редакторе */
export function AIPanel({ publicationId, flush, changeText, open, onToggle }: AIPanelProps) {
  const queryClient = useQueryClient();
  const providers = useProviders();
  const reviews = useReviews(publicationId);
  const request = useRequestReview(publicationId);
  const [chosen, setChosen] = useState(storedProvider);
  const [shown, setShown] = useState<Review | null>(null);
  const provider = pickProvider(providers.data ?? [], chosen);

  const choose = (value: AIProvider) => {
    localStorage.setItem(PROVIDER_STORAGE_KEY, value);
    setChosen(value);
  };

  /** Вернуть авторский текст, сохранённый перед вычиткой */
  const undoProofreading = async () => {
    let restored = false;
    await changeText(async () => {
      const versions = await publicationsApi.versions(publicationId);
      const before = versions.find((version) => version.source === "author");
      if (!before) {
        return;
      }
      await publicationsApi.restoreVersion(before.id);
      restored = true;
      await queryClient.invalidateQueries({ queryKey: publicationKeys.versions(publicationId) });
    });
    if (restored) {
      toast.success("Вернула текст до вычитки");
    } else {
      toast.error("Не нашлась версия до вычитки");
    }
  };

  const proofread = async () => {
    if (!provider) {
      return;
    }
    let review: Review | null = null;
    await changeText(async () => {
      review = await request.mutateAsync({ provider, kind: "proofreading" });
    });
    setShown(review);
    toast.success("Текст вычитан, правки в редакторе", {
      action: {
        label: "Откатить",
        onClick: () => void undoProofreading().catch((error: Error) => toast.error(error.message)),
      },
    });
  };

  const read = async () => {
    if (!provider) {
      return;
    }
    await flush();
    setShown(await request.mutateAsync({ provider, kind: "reading" }));
  };

  const busy = request.isPending;
  const pendingKind = busy ? request.variables?.kind : undefined;

  if (!open) {
    return (
      <aside aria-label="Агент">
        <button
          type="button"
          aria-expanded={false}
          onClick={onToggle}
          className="flex w-full items-center gap-2 rounded-xl border border-line bg-panel px-3 py-2 text-sm font-semibold hover:bg-raised"
        >
          <Bot className="size-4 text-amber-300" />
          Агент
          {busy ? <LoaderCircle className="size-4 animate-spin text-faint" /> : null}
          <PanelRightOpen className="ml-auto size-4 text-muted lg:ml-0" />
        </button>
      </aside>
    );
  }

  return (
    <aside aria-label="Агент" className="flex flex-col gap-3">
      <section className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-3">
        <h2 className="text-sm font-semibold">
          <button
            type="button"
            aria-expanded
            onClick={onToggle}
            className="flex w-full items-center gap-2 rounded-md hover:text-ink"
          >
            <Bot className="size-4 text-amber-300" />
            Агент
            <PanelRightClose className="ml-auto size-4 text-muted" />
          </button>
        </h2>
        <div role="radiogroup" aria-label="Выбор агента" className="flex flex-col gap-1">
          {(providers.data ?? []).map((item) => (
            <label
              key={item.provider}
              title={item.configured ? undefined : "Добавь ключ в «Учётные данные»"}
              className={cn(
                "flex items-center gap-2 rounded-md px-2 py-1 text-sm",
                item.configured ? "cursor-pointer hover:bg-raised" : "text-faint",
              )}
            >
              <input
                type="radio"
                name="ai-provider"
                value={item.provider}
                checked={provider === item.provider}
                disabled={!item.configured || busy}
                onChange={() => choose(item.provider)}
              />
              {item.name || PROVIDER_NAMES[item.provider]}
              {item.configured ? null : <span className="ml-auto text-xs">нет ключа</span>}
            </label>
          ))}
          {providers.isPending ? <p className="text-xs text-faint">Загрузка…</p> : null}
          {providers.data && !provider ? (
            <p className="text-xs text-muted">
              Ни у одного агента нет ключа. Добавь ключ OpenAI или DeepSeek в «Учётные данные».
            </p>
          ) : null}
        </div>
        <div className="flex flex-col gap-2">
          <Button
            variant="primary"
            disabled={!provider || busy}
            onClick={() => void proofread().catch(() => undefined)}
          >
            {pendingKind === "proofreading" ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <SpellCheck className="size-4" />
            )}
            Отправить на проверку
          </Button>
          <Button disabled={!provider || busy} onClick={() => void read().catch(() => undefined)}>
            {pendingKind === "reading" ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <MessageSquareText className="size-4" />
            )}
            Получить рецензию
          </Button>
          {busy ? (
            <p aria-live="polite" className="text-xs text-faint">
              {pendingKind === "proofreading" ? "Агент вычитывает текст…" : "Агент читает текст…"}
            </p>
          ) : null}
        </div>
      </section>
      {shown ? <ReviewCard review={shown} /> : null}
      <ReviewHistory
        reviews={(reviews.data ?? []).filter((item) => item.id !== shown?.id)}
        onOpen={setShown}
      />
    </aside>
  );
}

const KIND_TITLES = { proofreading: "Вычитка", reading: "Рецензия" } as const;

function ReviewCard({ review }: { readonly review: Review }) {
  const body = review.kind === "reading" ? review.result : review.notes;
  return (
    <section
      aria-label={KIND_TITLES[review.kind]}
      className="flex flex-col gap-2 rounded-xl border border-amber-400/30 bg-amber-500/5 p-3"
    >
      <h3 className="text-sm font-semibold">
        {KIND_TITLES[review.kind]} · {PROVIDER_NAMES[review.provider]}
      </h3>
      {body ? (
        <p className="text-sm whitespace-pre-wrap">{body}</p>
      ) : (
        <p className="text-sm text-muted">Правки внесены в текст, уточнений нет.</p>
      )}
      {review.kind === "proofreading" && body ? (
        <p className="text-xs text-faint">Уточнения редактора: эти места в тексте не менялись.</p>
      ) : null}
    </section>
  );
}

function ReviewHistory({
  reviews,
  onOpen,
}: {
  readonly reviews: ReadonlyArray<Review>;
  readonly onOpen: (review: Review) => void;
}) {
  if (!reviews.length) {
    return null;
  }
  return (
    <details className="rounded-xl border border-line bg-panel p-3 text-sm">
      <summary className="cursor-pointer text-muted">История ответов ({reviews.length})</summary>
      <ul className="mt-2 flex flex-col gap-1">
        {reviews.map((review) => (
          <li key={review.id}>
            <button
              type="button"
              onClick={() => onOpen(review)}
              className="w-full rounded px-2 py-1 text-left hover:bg-raised"
            >
              {KIND_TITLES[review.kind]} · {PROVIDER_NAMES[review.provider]} ·{" "}
              <span className="text-faint">{formatDateTime(review.createdAt)}</span>
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
