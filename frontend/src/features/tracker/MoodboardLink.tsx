import { Clapperboard, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import type { SlotContracts } from "@/app/slotRegistry";
import { Button, Field, IconButton, Input } from "@/components/ui";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

import type { TitleKind } from "./api";
import { useItem, useLinkedItem, useSimilarItems } from "./hooks";
import { KIND_LABELS, shelfOf } from "./options";

const SEARCH_DELAY_MS = 300;
/** Пустой список видов — искать на всех полках */
const ANY_KIND: ReadonlyArray<TitleKind> = [];

/** Ссылка с мудборда на позицию трекера; удалённая позиция просто не показывается */
export function MoodboardTrackerLink({ itemId }: SlotContracts["moodboardTrackerLink"]) {
  const { data: item } = useLinkedItem(itemId);
  if (!item) {
    return null;
  }
  const Icon = shelfOf(item.kind).icon;
  return (
    <Link
      to={`/tracker?item=${encodeURIComponent(item.id)}`}
      title={`${KIND_LABELS[item.kind]}: ${item.title}`}
      className="flex min-w-0 items-center gap-1 text-xs text-section-tracker hover:underline"
    >
      <Icon className="size-3 shrink-0" />
      <span className="truncate">{item.title}</span>
    </Link>
  );
}

/** Выбор позиции трекера, к которой относится мудборд: поиск по названию и автору */
export function MoodboardTrackerPicker(props: SlotContracts["moodboardTrackerPicker"]) {
  return props.itemId ? (
    <ChosenItem itemId={props.itemId} onClear={() => props.onChange(null)} />
  ) : (
    <ItemSearch onChoose={props.onChange} />
  );
}

function ChosenItem({
  itemId,
  onClear,
}: {
  readonly itemId: string;
  readonly onClear: () => void;
}) {
  const { data: item, isPending } = useItem(itemId);
  const missing = isPending ? "Загрузка…" : "Позиции уже нет в трекере";
  return (
    <div role="group" aria-label="Из трекера" className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted">Из трекера</span>
      <div className="flex items-center gap-2 rounded-md border border-line px-3 py-1 text-sm">
        <Clapperboard className="size-4 shrink-0 text-section-tracker" />
        <span className="min-w-0 flex-1 truncate">
          {item ? `${item.title} · ${KIND_LABELS[item.kind]}` : missing}
        </span>
        <IconButton label="Убрать связь с трекером" size="sm" onClick={onClear}>
          <X className="size-3.5" />
        </IconButton>
      </div>
    </div>
  );
}

function ItemSearch({ onChoose }: { readonly onChoose: (itemId: string) => void }) {
  const [search, setSearch] = useState("");
  const query = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);
  const { data: items } = useSimilarItems(ANY_KIND, query);
  return (
    <div className="flex flex-col gap-1">
      <Field label="Из трекера" hint="Книга, фильм, сериал или игра, к которой это относится">
        {(control) => (
          <Input
            {...control}
            value={search}
            placeholder="Начни вводить название"
            onChange={(event) => setSearch(event.target.value)}
            // Enter в поиске не должен отправить форму мудборда
            onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
          />
        )}
      </Field>
      {items?.length === 0 ? <p className="text-sm text-muted">В трекере такого нет.</p> : null}
      {items?.length ? (
        <ul aria-label="Найдено в трекере" className="flex max-h-40 flex-col overflow-y-auto">
          {items.map((item) => (
            <li key={item.id}>
              <Button
                variant="ghost"
                className="w-full justify-start"
                onClick={() => onChoose(item.id)}
              >
                <span className="truncate">{item.title}</span>
                <span className="text-xs text-faint">{KIND_LABELS[item.kind]}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
