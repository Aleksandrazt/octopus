import { Check, ChevronDown, History, Star } from "lucide-react";
import { DropdownMenu } from "radix-ui";

import { POPOVER_CLASS } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatShortDay } from "@/lib/dates";

import type { TrackedPass } from "./api";

/** Значение пункта нынешнего раза: у прошлых — UUID записи истории */
const CURRENT = "current";

const ITEM =
  "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted outline-none " +
  "select-none data-[highlighted]:bg-raised data-[highlighted]:text-ink data-[state=checked]:text-ink";

interface PassSelectProps {
  readonly passes: ReadonlyArray<TrackedPass>;
  readonly value: string | null;
  readonly onChange: (passId: string | null) => void;
  readonly className?: string;
}

/**
 * Выбор раза позиции: «Раз 1», «Раз 2», …, «Сейчас»; прошлые разы — только просмотр.
 * Небольшая метка в духе меток статуса и меню в стиле приложения вместо системного
 * списка. Выбранный прошлый раз подсвечивается цветом трекера, чтобы было видно,
 * что на экране не нынешний
 */
export function PassSelect({ passes, value, onChange, className }: PassSelectProps) {
  const index = passes.findIndex((record) => record.id === value);
  const label = index < 0 ? "Сейчас" : `Раз ${index + 1}`;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={`Какой раз показать: ${label}`}
          className={cn(
            "inline-flex h-6 items-center gap-1 rounded-full pr-1.5 pl-2 text-[11px] transition-colors outline-none",
            "focus-visible:ring-1 focus-visible:ring-section-tracker/60",
            index < 0
              ? "bg-raised text-muted hover:text-ink data-[state=open]:text-ink"
              : "bg-section-tracker/15 text-section-tracker",
            className,
          )}
        >
          <History aria-hidden className="size-3 shrink-0" />
          {label}
          <ChevronDown aria-hidden className="size-3 shrink-0" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          className={cn(POPOVER_CLASS, "min-w-52")}
        >
          <DropdownMenu.RadioGroup
            value={value ?? CURRENT}
            onValueChange={(next) => onChange(next === CURRENT ? null : next)}
          >
            {passes.map((record, number) => (
              <DropdownMenu.RadioItem key={record.id} value={record.id} className={ITEM}>
                <Indicator />
                <span className="flex-1">Раз {number + 1}</span>
                <PassHint record={record} />
              </DropdownMenu.RadioItem>
            ))}
            <DropdownMenu.Separator className="my-1 h-px bg-line" />
            <DropdownMenu.RadioItem value={CURRENT} className={ITEM}>
              <Indicator />
              Сейчас
            </DropdownMenu.RadioItem>
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** Место под галочку выбранного пункта: пункты стоят ровно и без неё */
function Indicator() {
  return (
    <span className="flex size-4 items-center justify-center">
      <DropdownMenu.ItemIndicator>
        <Check className="size-3.5 text-section-tracker" />
      </DropdownMenu.ItemIndicator>
    </span>
  );
}

/** Приметы раза в пункте меню: дата окончания и оценка */
function PassHint({ record }: { readonly record: TrackedPass }) {
  return (
    <span className="flex items-center gap-2 text-xs text-faint">
      {record.finishedAt ? formatShortDay(record.finishedAt) : null}
      {record.rating !== null ? (
        <span className="inline-flex items-center gap-0.5 text-rating">
          <Star aria-hidden className="size-3 fill-current" />
          {record.rating}
        </span>
      ) : null}
    </span>
  );
}
