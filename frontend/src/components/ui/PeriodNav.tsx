import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

import { shiftDay, toIsoDate, today } from "@/lib/dates";
import { type Period, toDate } from "@/lib/periods";

import { Button, IconButton } from "./Button";
import { Input } from "./Field";
import { PageTitle } from "./PageTitle";

interface PeriodNavProps {
  readonly period: Period;
  /** Выбранный день, YYYY-MM-DD */
  readonly day: string;
  readonly onChange: (day: string) => void;
  /** Действия справа от выбора даты */
  readonly children?: ReactNode;
}

/** Заголовок дня или недели со стрелками, возвратом к текущему отрезку и выбором даты */
export function PeriodNav({ period, day, onChange, children }: PeriodNavProps) {
  const shift = (direction: 1 | -1) =>
    onChange(toIsoDate(shiftDay(toDate(day), direction * period.days)));
  return (
    <div className="flex flex-wrap items-center gap-2">
      <IconButton label={period.previous} onClick={() => shift(-1)}>
        <ChevronLeft className="size-4" />
      </IconButton>
      <PageTitle variant="compact" className="min-w-48">
        {period.title(day)}
      </PageTitle>
      <IconButton label={period.next} onClick={() => shift(1)}>
        <ChevronRight className="size-4" />
      </IconButton>
      {period.isCurrent(day) ? null : (
        <Button onClick={() => onChange(today())}>{period.current}</Button>
      )}
      <Input
        type="date"
        aria-label="Дата"
        className="ml-auto w-auto"
        value={day}
        onChange={(event) => event.target.value && onChange(event.target.value)}
      />
      {children}
    </div>
  );
}
