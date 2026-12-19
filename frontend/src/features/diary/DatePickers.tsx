import { isSameDay, isSameMonth } from "date-fns";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Popover } from "radix-ui";
import { useState, type ReactNode } from "react";

import { IconButton } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { formatMonth, monthGrid, monthLabels, shiftMonth, weekdayLabels } from "@/lib/dates";

const CONTENT =
  "z-50 w-72 rounded-xl border border-line bg-panel p-3 text-sm shadow-2xl shadow-black/40";
const CELL =
  "rounded-md py-1.5 text-center hover:bg-raised focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none";
const SELECTED = "bg-section-diary-deep font-semibold text-white hover:bg-section-diary-deep";
const CURRENT = "ring-1 ring-section-diary/60";
const FOOTER_LINK = "text-xs text-section-diary hover:underline";

interface PickerProps {
  readonly label: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly trigger: ReactNode;
  readonly children: ReactNode;
}

/** Заголовок-кнопка со стрелкой, по нажатию на который открывается выбор */
function Picker({ label, open, onOpenChange, trigger, children }: PickerProps) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      {/* Имя кнопки — сам заголовок, чтобы он оставался понятным; подсказка — во всплывающем title */}
      <Popover.Trigger
        title={label}
        className="group inline-flex items-center gap-1.5 rounded-md text-left hover:text-section-diary focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        <span className="first-letter:uppercase">{trigger}</span>
        <ChevronDown
          aria-hidden
          className="size-5 shrink-0 text-faint transition-transform group-hover:text-section-diary group-data-[state=open]:rotate-180"
        />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={8} className={CONTENT} aria-label={label}>
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

interface StepperProps {
  readonly title: ReactNode;
  readonly previous: string;
  readonly next: string;
  readonly onStep: (amount: number) => void;
}

/** Строка «‹ заголовок ›» для смены года или месяца внутри выбора */
function Stepper({ title, previous, next, onStep }: StepperProps) {
  return (
    <div className="mb-2 flex items-center gap-1">
      <IconButton label={previous} onClick={() => onStep(-1)}>
        <ChevronLeft className="size-4" />
      </IconButton>
      <div className="flex-1 text-center font-medium">{title}</div>
      <IconButton label={next} onClick={() => onStep(1)}>
        <ChevronRight className="size-4" />
      </IconButton>
    </div>
  );
}

/** Сетка из 12 месяцев выбранного года */
function MonthsOfYear({
  year,
  selected,
  onPick,
}: {
  readonly year: number;
  readonly selected: Date;
  readonly onPick: (month: Date) => void;
}) {
  const now = new Date();
  return (
    <div className="grid grid-cols-4 gap-1">
      {monthLabels().map((label, index) => {
        const month = new Date(year, index, 1);
        return (
          <button
            key={label}
            type="button"
            aria-pressed={isSameMonth(month, selected)}
            className={cn(
              CELL,
              isSameMonth(month, now) && CURRENT,
              isSameMonth(month, selected) && SELECTED,
            )}
            onClick={() => onPick(month)}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** Название месяца в календаре: по нажатию выбираются год и месяц */
export function MonthPicker({
  month,
  onPick,
  children,
}: {
  readonly month: Date;
  readonly onPick: (month: Date) => void;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(month.getFullYear());
  const pick = (target: Date) => {
    setOpen(false);
    onPick(target);
  };

  return (
    <Picker
      label="Выбрать месяц и год"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setYear(month.getFullYear());
      }}
      trigger={children}
    >
      <Stepper
        title={year}
        previous="Предыдущий год"
        next="Следующий год"
        onStep={(amount) => setYear((current) => current + amount)}
      />
      <MonthsOfYear year={year} selected={month} onPick={pick} />
      <div className="mt-3 text-right">
        <button type="button" className={FOOTER_LINK} onClick={() => pick(new Date())}>
          Этот месяц
        </button>
      </div>
    </Picker>
  );
}

/**
 * Дата на странице дня: по нажатию открывается календарик месяца, а нажатие на его
 * название переключает на выбор месяца и года
 */
export function DayPicker({
  date,
  onPick,
  children,
}: {
  readonly date: Date;
  readonly onPick: (day: Date) => void;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(date);
  const [choosingMonth, setChoosingMonth] = useState(false);
  const pick = (day: Date) => {
    setOpen(false);
    onPick(day);
  };

  return (
    <Picker
      label="Выбрать другой день"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setMonth(date);
        setChoosingMonth(false);
      }}
      trigger={children}
    >
      {choosingMonth ? (
        <>
          <Stepper
            title={month.getFullYear()}
            previous="Предыдущий год"
            next="Следующий год"
            onStep={(amount) => setMonth((current) => shiftMonth(current, amount * 12))}
          />
          <MonthsOfYear
            year={month.getFullYear()}
            selected={month}
            onPick={(target) => {
              setMonth(target);
              setChoosingMonth(false);
            }}
          />
        </>
      ) : (
        <>
          <Stepper
            title={
              <button
                type="button"
                aria-label={`Сменить месяц и год: ${formatMonth(month)}`}
                className="rounded-md px-2 py-0.5 capitalize hover:bg-raised"
                onClick={() => setChoosingMonth(true)}
              >
                {formatMonth(month)}
              </button>
            }
            previous="Предыдущий месяц"
            next="Следующий месяц"
            onStep={(amount) => setMonth((current) => shiftMonth(current, amount))}
          />
          <DaysOfMonth month={month} selected={date} onPick={pick} />
        </>
      )}
      <div className="mt-3 text-right">
        <button type="button" className={FOOTER_LINK} onClick={() => pick(new Date())}>
          Сегодня
        </button>
      </div>
    </Picker>
  );
}

function DaysOfMonth({
  month,
  selected,
  onPick,
}: {
  readonly month: Date;
  readonly selected: Date;
  readonly onPick: (day: Date) => void;
}) {
  const now = new Date();
  return (
    <div className="grid grid-cols-7 gap-0.5">
      {weekdayLabels().map((label) => (
        <span key={label} className="pb-1 text-center text-xs text-faint uppercase">
          {label}
        </span>
      ))}
      {monthGrid(month).map((day) => (
        <button
          key={day.toISOString()}
          type="button"
          aria-pressed={isSameDay(day, selected)}
          aria-label={day.toLocaleDateString("ru-RU", { dateStyle: "long" })}
          className={cn(
            CELL,
            !isSameMonth(day, month) && "text-faint",
            isSameDay(day, now) && CURRENT,
            isSameDay(day, selected) && SELECTED,
          )}
          onClick={() => onPick(day)}
        >
          {day.getDate()}
        </button>
      ))}
    </div>
  );
}
