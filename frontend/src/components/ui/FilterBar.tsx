import { Check, ChevronDown, X } from "lucide-react";
import { Popover } from "radix-ui";
import { useRef, useState, type ReactNode } from "react";

import { cn } from "@/lib/cn";

import { IconButton } from "./Button";
import { buttonClassName, filterControlClassName, FOCUS_RING, POPOVER_CLASS } from "./styles";

interface FilterBarProps {
  /** Поиск или переключатель статуса: занимает всё место, свободное от кнопок отбора */
  readonly lead: ReactNode;
  /** Выбран ли хоть один отбор, который снимает onReset */
  readonly active: boolean;
  readonly onReset: () => void;
  /** FilterMenu и Select с классом filterControlClassName */
  readonly children?: ReactNode;
}

/**
 * Строка отбора над списком. Ширина кнопок не зависит от выбранного, а место под сброс занято
 * всегда, поэтому список под строкой не сдвигается. В узкой колонке кнопки уходят на вторую
 * строку и делят её поровну
 */
export function FilterBar({ lead, active, onReset, children }: FilterBarProps) {
  const bar = useRef<HTMLDivElement>(null);
  return (
    <div ref={bar} tabIndex={-1} className="@container outline-none">
      <div className="flex flex-col gap-2 @2xl:flex-row @2xl:items-center">
        <div className="min-w-0 @2xl:flex-1">{lead}</div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 @2xl:flex-nowrap">
          {children}
          <IconButton
            label="Очистить отбор"
            className="ml-auto @2xl:order-first"
            style={{ visibility: active ? "visible" : "hidden" }}
            onClick={() => {
              onReset();
              // Кнопка сейчас скроется: фокус остаётся в строке, а не уходит в начало страницы
              bar.current?.focus();
            }}
          >
            <X className="size-4" />
          </IconButton>
        </div>
      </div>
    </div>
  );
}

interface FilterMenuProps {
  /** Что отбирают; эта подпись видна на кнопке, пока ничего не выбрано */
  readonly label: string;
  /** Выбранное для подписи на кнопке */
  readonly chosen?: ReactNode;
  /** Ключ выбранного: когда он меняется, меню закрывается. Для выбора нескольких не нужен */
  readonly choice?: string | undefined;
  /** Класс окна, например своя ширина */
  readonly className?: string;
  /** Класс кнопки, если меню стоит не в строке отбора */
  readonly triggerClassName?: string | undefined;
  readonly children: ReactNode;
}

/** Кнопка отбора с меню. Меню открывается поверх списка и не сдвигает его */
export function FilterMenu({
  label,
  chosen,
  choice,
  className,
  triggerClassName,
  children,
}: FilterMenuProps) {
  const [open, setOpen] = useState(false);
  const [seenChoice, setSeenChoice] = useState(choice);
  if (choice !== seenChoice) {
    setSeenChoice(choice);
    setOpen(false);
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className={buttonClassName({
          className: cn(
            "justify-between px-3",
            filterControlClassName(Boolean(chosen)),
            triggerClassName,
          ),
        })}
      >
        <span className="min-w-0 truncate">
          {chosen ? (
            <>
              <span className="sr-only">{label}:</span> {chosen}
            </>
          ) : (
            label
          )}
        </span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-faint" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label={label}
          align="end"
          sideOffset={6}
          collisionPadding={12}
          className={cn(
            POPOVER_CLASS,
            "flex max-h-(--radix-popover-content-available-height) w-56 max-w-[calc(100vw-1.5rem)] flex-col overflow-y-auto",
            className,
          )}
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

interface FilterGroupProps {
  /** Имя группы для экранного диктора */
  readonly label: string;
  /** Варианты уточняют строку над группой, поэтому стоят с отступом */
  readonly nested?: boolean;
  /** Строки FilterOption */
  readonly children: ReactNode;
}

/** Список вариантов внутри меню отбора */
export function FilterGroup({ label, nested = false, children }: FilterGroupProps) {
  return (
    <div role="group" aria-label={label} className={cn("flex flex-col", nested && "pl-5")}>
      {children}
    </div>
  );
}

interface FilterOptionProps {
  readonly selected: boolean;
  /** Выбрано не само значение, а уточнение под ним: строка подсвечена, но без галочки */
  readonly partial?: boolean;
  readonly onSelect: () => void;
  readonly children: ReactNode;
}

/** Строка меню отбора: у выбранной галочка */
export function FilterOption({ selected, partial = false, onSelect, children }: FilterOptionProps) {
  return (
    <button
      type="button"
      aria-pressed={partial ? "mixed" : selected}
      onClick={onSelect}
      className={cn(
        "flex h-8 items-center gap-2 rounded-md px-2 text-left text-sm transition-colors hover:bg-raised",
        FOCUS_RING,
        selected || partial ? "text-ink" : "text-muted hover:text-ink",
      )}
    >
      {children}
      {selected ? <Check aria-hidden className="ml-auto size-4 shrink-0 text-accent" /> : null}
    </button>
  );
}
