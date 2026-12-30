import { Plus, ShoppingBag } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";

import {
  ActionButton,
  Button,
  Chip,
  EmptyState,
  FilterBar,
  FilterGroup,
  FilterMenu,
  FilterOption,
  InlineNotice,
  NoResults,
  SearchInput,
  SectionHeader,
  Select,
  LoadingNote,
  CHIP_STRIP_CLASS,
  filterControlClassName,
} from "@/components/ui";
import { SECTIONS } from "@/app/sections";
import { keysOf } from "@/lib/choices";
import { cn } from "@/lib/cn";
import { useCurrentInView } from "@/lib/useCurrentInView";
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
  const statuses = useCurrentInView<HTMLElement>();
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

  const resetFilter = () => update({ category: "", priority: "" });

  return (
    <div className="flex h-full flex-col">
      <SectionHeader
        section={SECTIONS.wishlist}
        actions={
          <ActionButton
            variant="primary"
            icon={Plus}
            label="Добавить"
            onClick={() => setCreating(true)}
          />
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        <div className="mx-auto flex max-w-4xl flex-col gap-4 px-4 py-6 md:px-8">
          <nav ref={statuses} aria-label="Статус" className={CHIP_STRIP_CLASS}>
            {keysOf(STATUS_TABS).map((key) => (
              <Chip
                size="md"
                tone="success"
                key={key}
                pressed={tab === key}
                onClick={() => update({ tab: key })}
              >
                {STATUS_TABS[key].label}
              </Chip>
            ))}
          </nav>
          <FilterBar
            active={Boolean(category) || priorities.length > 0}
            onReset={resetFilter}
            lead={
              <SearchInput
                value={search}
                onValueChange={setSearch}
                clearable
                placeholder="Поиск по названию, ссылке, заметке"
                aria-label="Поиск"
              />
            }
          >
            <Select
              aria-label="Категория"
              className={filterControlClassName(Boolean(category))}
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
            <FilterMenu
              label="Приоритет"
              chosen={PRIORITY_ORDER.filter((priority) => priorities.includes(priority))
                .map((priority) => PRIORITY_VIEWS[priority].label)
                .join(", ")}
            >
              <FilterGroup label="Приоритет">
                {PRIORITY_ORDER.map((priority) => (
                  <FilterOption
                    key={priority}
                    selected={priorities.includes(priority)}
                    onSelect={() => togglePriority(priority)}
                  >
                    <span className={cn("size-2 rounded-full", PRIORITY_VIEWS[priority].tone)} />
                    {PRIORITY_VIEWS[priority].label}
                  </FilterOption>
                ))}
              </FilterGroup>
            </FilterMenu>
            <Select
              aria-label="Сортировка"
              className={filterControlClassName(false)}
              value={sort}
              onChange={(event) => update({ sort: event.target.value })}
            >
              {keysOf(SORT_OPTIONS).map((key) => (
                <option key={key} value={key}>
                  {SORT_OPTIONS[key].label}
                </option>
              ))}
            </Select>
          </FilterBar>
          {/* Место под сумму занято и до её загрузки, чтобы список не сдвигался */}
          <div className="min-h-5">
            <Totals filter={filter} />
          </div>
          <WishList
            filter={filter}
            sortKey={sort}
            onCreate={() => setCreating(true)}
            onReset={() => {
              setSearch("");
              resetFilter();
            }}
          />
        </div>
      </div>
      {creating ? <CreateWishDialog open onOpenChange={setCreating} /> : null}
    </div>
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
  /** Сбрасывает поиск, категорию и важность; вкладка статуса остаётся */
  readonly onReset: () => void;
}

function WishList({ filter, sortKey, onCreate, onReset }: WishListProps) {
  const { wishes, isPending, isError, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useWishList(filter, SORT_OPTIONS[sortKey].sort);

  if (isPending) {
    return <LoadingNote />;
  }
  if (isError) {
    return <InlineNotice>Не удалось загрузить покупки: {error.message}</InlineNotice>;
  }
  if (!wishes.length) {
    if (filter.search || filter.category || filter.priorities?.length) {
      return <NoResults onReset={onReset} />;
    }
    return (
      <EmptyState
        icon={ShoppingBag}
        action={
          <Button variant="primary" onClick={onCreate}>
            <Plus className="size-4" />
            Добавить покупку
          </Button>
        }
      >
        Здесь пусто. Добавь то, что хочется купить: название, цену и ссылку.
      </EmptyState>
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
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel shadow-sm shadow-black/20">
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
