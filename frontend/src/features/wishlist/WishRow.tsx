import { CalendarClock, Check, ExternalLink, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";

import { IconButton } from "@/components/ui/Button";
import { Confirm } from "@/components/ui/Dialog";
import { cn } from "@/lib/cn";
import { formatShortDay } from "@/lib/dates";
import { safeHref } from "@/lib/safeHref";

import type { Wish } from "./api";
import { useChangeStatus, useDeleteWish } from "./hooks";
import { formatMoney, linkHost, PRIORITY_VIEWS, STATUS_LABELS } from "./options";
import { EditWishDialog } from "./WishForm";

/** Строка покупки: приоритет, название со ссылкой, категория, цена и быстрые действия */
export function WishRow({ wish }: { readonly wish: Wish }) {
  const [editing, setEditing] = useState(false);
  const changeStatus = useChangeStatus(wish.id);
  const remove = useDeleteWish();
  const done = wish.status === "purchased" || wish.status === "cancelled";
  const priority = PRIORITY_VIEWS[wish.priority];
  const wishHref = safeHref(wish.url);

  return (
    <li
      aria-label={wish.title}
      className="group flex items-center gap-3 rounded-lg border border-line bg-panel px-3 py-2.5 hover:border-section-wishlist/50"
    >
      <span
        title={`Приоритет: ${priority.label}`}
        aria-label={`Приоритет: ${priority.label}`}
        className={cn("size-2.5 shrink-0 rounded-full", priority.tone, done && "opacity-40")}
      />
      <div className="min-w-0 flex-1">
        {/* Длинное название переносится целиком, а не обрезается: на телефоне иначе видно
            только «iPhone 18 Pro M…». Метка статуса уходит на следующую строку */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <button
            type="button"
            onClick={() => setEditing(true)}
            className={cn(
              "max-w-full text-left text-sm font-medium break-words hover:underline",
              done && "text-muted line-through",
            )}
          >
            {wish.title}
          </button>
          {wish.status === "in_progress" ? (
            <span className="shrink-0 rounded bg-warning/15 px-1.5 text-[11px] text-warning">
              {STATUS_LABELS.in_progress}
            </span>
          ) : null}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
          {wish.category ? <span className="text-section-wishlist">{wish.category}</span> : null}
          {wishHref ? (
            <a
              href={wishHref}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 hover:text-ink"
            >
              <ExternalLink className="size-3" />
              {linkHost(wishHref)}
            </a>
          ) : null}
          {wish.targetDate ? (
            <span className="inline-flex items-center gap-1">
              <CalendarClock className="size-3" />к {formatShortDay(wish.targetDate)}
            </span>
          ) : null}
          {wish.status === "purchased" && wish.purchasedAt ? (
            <span>куплено {formatShortDay(wish.purchasedAt)}</span>
          ) : null}
        </div>
      </div>
      <span className="shrink-0 text-right text-sm font-semibold tabular-nums">
        {wish.price && wish.currency ? (
          formatMoney(wish.price, wish.currency)
        ) : (
          <span className="font-normal text-faint">без цены</span>
        )}
      </span>
      <span className="flex shrink-0 items-center">
        {done ? (
          <IconButton
            label={`Вернуть в список: ${wish.title}`}
            disabled={changeStatus.isPending}
            onClick={() => changeStatus.mutate("planned")}
          >
            <RotateCcw className="size-4" />
          </IconButton>
        ) : (
          <IconButton
            label={`Куплено: ${wish.title}`}
            disabled={changeStatus.isPending}
            className="hover:text-section-wishlist"
            onClick={() => changeStatus.mutate("purchased")}
          >
            <Check className="size-4" />
          </IconButton>
        )}
        <IconButton label={`Изменить: ${wish.title}`} onClick={() => setEditing(true)}>
          <Pencil className="size-3.5" />
        </IconButton>
        <Confirm
          trigger={
            <IconButton label={`Удалить: ${wish.title}`}>
              <Trash2 className="size-3.5" />
            </IconButton>
          }
          title="Удалить покупку?"
          subject={wish.title}
          description="Покупка будет удалена без возможности восстановления."
          confirmLabel="Удалить"
          onConfirm={() => remove.mutate(wish.id)}
        />
      </span>
      {editing ? <EditWishDialog wish={wish} open onOpenChange={setEditing} /> : null}
    </li>
  );
}
