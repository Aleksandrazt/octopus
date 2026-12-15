import { Plus, Search, ShoppingBag } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";

import { SECTIONS } from "@/app/sections";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Field";
import { SectionIcon } from "@/components/ui/SectionIcon";
import { cn } from "@/lib/cn";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

import type { Wish, WishFilter, WishPriority } from "./api";
import { groupByCategory, groupByCurrency, type WishGroup } from "./grouping";
import { useCategories, useTotals, useWishList } from "./hooks";
import {
  DEFAULT_SORT,
  DEFAULT_TAB,
  formatMoney,
  isPriority,
  isSortKey,
  isStatusTab,
  PRIORITY_ORDER,
  PRIORITY_VIEWS,
  SORT_OPTIONS,
  STATUS_TABS,
  type SortKey,
  type StatusTab,
} from "./options";
import { CreateWishDialog } from "./WishForm";
import { WishRow } from "./WishRow";

const SEARCH_DELAY_MS = 300;

/**
 * Состояние отбора и сортировки живёт в адресе: список открывается в том же виде
 * после перезагрузки и по ссылке
 */
function useListParams() {
  const [params, setParams] = useSearchParams();
  const tabParam = params.get("tab");
  const sortParam = params.get("sort");
  const tab: StatusTab = isStatusTab(tabParam) ? tabParam : DEFAULT_TAB;
  const sort: SortKey = isSortKey(sortParam) ? sortParam : DEFAULT_SORT;
  const category = params.get("category") ?? "";
  const priorities = (params.get("priority") ?? "").split(",").filter(isPriority);

  const update = (changes: Record<string, string>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        Object.entries(changes).forEach(([key, value]) =>
          value ? next.set(key, value) : next.delete(key),
        );
        return next;
      },
      { replace: true },
    );

  return { tab, sort, category, priorities, update };
}

/** Раздел покупок: отбор, сортировка, итоговая сумма и список желаний */
const GROUPINGS: Partial<Record<string, (wishes: ReadonlyArray<Wish>) => WishGroup[]>> = {
  category: groupByCategory,
  cheap: groupByCurrency,
  expensive: groupByCurrency,
};

export function WishlistPage() {
  const { tab, sort, category, priorities, update } = useListParams();
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const debouncedSearch = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);
  const filter: WishFilter = {
    search: debouncedSearch || undefined,
    statuses: STATUS_TABS[tab].statuses,
    priorities,
    category: category || undefined,
  };
  const categories = useCategories().data ?? [];

  const togglePriority = (priority: WishPriority) => {
    const next = priorities.includes(priority)
      ? priorities.filter((item) => item !== priority)
      : [...priorities, priority];
    update({ priority: next.join(",") });
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
        <SectionIcon section={SECTIONS.wishlist} />
        <span className="text-sm font-medium">{SECTIONS.wishlist.title}</span>
        <Button
          variant="primary"
          className="ml-auto"
          aria-label="Добавить"
          onClick={() => setCreating(true)}
        >
          <Plus className="size-4" />
          <span className="hidden sm:inline">Добавить</span>
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-4 px-4 py-6 md:px-8">
          <nav aria-label="Статус" className="flex flex-wrap gap-1">
            {(Object.keys(STATUS_TABS) as StatusTab[]).map((key) => (
              <Chip key={key} active={tab === key} onClick={() => update({ tab: key })}>
                {STATUS_TABS[key].label}
              </Chip>
            ))}
          </nav>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex h-8 min-w-48 flex-1 items-center gap-2 rounded-md border border-line bg-canvas px-2.5 focus-within:border-accent">
              <Search className="size-4 text-faint" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Поиск по названию, ссылке, заметке"
                aria-label="Поиск"
                className="w-full bg-transparent text-sm outline-none placeholder:text-faint"
              />
            </label>
            <Select
              aria-label="Категория"
              className="w-auto"
              value={category}
              onChange={(event) => update({ category: event.target.value })}
            >
              <option value="">Все категории</option>
              {categories.map(({ name, count }) => (
                <option key={name} value={name}>
                  {name} ({count})
                </option>
              ))}
            </Select>
            <Select
              aria-label="Сортировка"
              className="w-auto"
              value={sort}
              onChange={(event) => update({ sort: event.target.value })}
            >
              {(Object.keys(SORT_OPTIONS) as SortKey[]).map((key) => (
                <option key={key} value={key}>
                  {SORT_OPTIONS[key].label}
                </option>
              ))}
            </Select>
          </div>
          <div role="group" aria-label="Приоритет" className="flex flex-wrap items-center gap-1">
            {PRIORITY_ORDER.map((priority) => (
              <Chip
                key={priority}
                active={priorities.includes(priority)}
                onClick={() => togglePriority(priority)}
              >
                <span className={cn("size-2 rounded-full", PRIORITY_VIEWS[priority].tone)} />
                {PRIORITY_VIEWS[priority].label}
              </Chip>
            ))}
          </div>
          <Totals filter={filter} />
          <WishList filter={filter} sortKey={sort} onCreate={() => setCreating(true)} />
        </div>
      </div>
      {creating ? <CreateWishDialog open onOpenChange={setCreating} /> : null}
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-full border border-line px-3 text-sm text-muted hover:text-ink",
        active && "border-emerald-400/70 bg-emerald-500/15 text-ink",
      )}
    >
      {children}
    </button>
  );
}

/** Сумма отобранных покупок по валютам: разные валюты не складываются */
function Totals({ filter }: { readonly filter: WishFilter }) {
  const { data: totals } = useTotals(filter);
  if (!totals?.length) {
    return null;
  }
  const count = totals.reduce((sum, item) => sum + item.count, 0);
  return (
    <p aria-label="Итого" className="text-sm text-muted">
      Итого:{" "}
      <span className="font-semibold text-ink">
        {totals.map((item) => formatMoney(item.total, item.currency)).join(" + ")}
      </span>{" "}
      · позиций с ценой: {count}
    </p>
  );
}

interface WishListProps {
  readonly filter: WishFilter;
  readonly sortKey: SortKey;
  readonly onCreate: () => void;
}

function WishList({ filter, sortKey, onCreate }: WishListProps) {
  const { wishes, isPending, isError, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useWishList(filter, SORT_OPTIONS[sortKey].sort);

  if (isPending) {
    return <p className="text-muted">Загрузка…</p>;
  }
  if (isError) {
    return (
      <p role="alert" className="text-red-300">
        Не удалось загрузить покупки: {error.message}
      </p>
    );
  }
  if (!wishes.length) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-line px-6 py-12 text-center">
        <ShoppingBag className="size-10 text-faint" />
        <p className="max-w-sm text-sm text-muted">
          Здесь пусто. Добавь то, что хочется купить: название, цену и ссылку.
        </p>
        <Button variant="primary" onClick={onCreate}>
          <Plus className="size-4" />
          Добавить покупку
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {/* При сортировке по категориям или цене список делится на группы с заголовками */}
      {(GROUPINGS[sortKey]?.(wishes) ?? [{ title: null, wishes }]).map((group) => (
        <section key={group.title ?? "all"} aria-label={group.title ?? "Покупки"}>
          {group.title ? (
            <h2 className="mb-2 text-xs font-semibold tracking-wide text-faint uppercase">
              {group.title}
            </h2>
          ) : null}
          <ul className="flex flex-col gap-1.5">
            {group.wishes.map((wish) => (
              <WishRow key={wish.id} wish={wish} />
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
          {isFetchingNextPage ? "Загрузка…" : "Показать ещё"}
        </Button>
      ) : null}
    </div>
  );
}
