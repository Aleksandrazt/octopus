import { Check, ChevronLeft, ChevronRight, Pill } from "lucide-react";
import { Link, useSearchParams } from "react-router";

import { Button, CardSection, IconButton } from "@/components/ui";
import { formatDay, parseIsoDate, shiftDay, toIsoDate, today } from "@/lib/dates";
import { cn } from "@/lib/cn";

import { CARE_PERIODS, type CareDay, type Dose } from "./api";
import { CareLayout, LoadState } from "./CareLayout";
import { useCareDay, useMarkIntake } from "./hooks";
import { PERIOD_LABELS } from "./options";
import { StepChain } from "./StepChain";

const DAY_PARAM = "day";

/** Что сделать в выбранный день: уход за кожей утром и вечером и приёмы с отметками */
export function TodayPage() {
  const [params, setParams] = useSearchParams();
  const requested = parseIsoDate(params.get(DAY_PARAM) ?? undefined);
  const shown = requested ?? parseToday();
  const day = toIsoDate(shown);
  const { data, isPending, error } = useCareDay(day);

  const setDay = (next: string) =>
    setParams(next === today() ? {} : { [DAY_PARAM]: next }, { replace: true });

  return (
    <CareLayout>
      <div className="flex flex-wrap items-center gap-2">
        <IconButton label="Предыдущий день" onClick={() => setDay(toIsoDate(shiftDay(shown, -1)))}>
          <ChevronLeft className="size-4" />
        </IconButton>
        <h2 className="text-lg font-semibold">{formatDay(shown)}</h2>
        <IconButton label="Следующий день" onClick={() => setDay(toIsoDate(shiftDay(shown, 1)))}>
          <ChevronRight className="size-4" />
        </IconButton>
        {day !== today() ? <Button onClick={() => setDay(today())}>Сегодня</Button> : null}
      </div>
      <LoadState isPending={isPending} error={error} what="день" />
      {data ? <CareDayView care={data} /> : null}
    </CareLayout>
  );
}

/** Сегодняшний день датой: today() всегда даёт верную дату */
function parseToday(): Date {
  return parseIsoDate(today()) ?? new Date();
}

function CareDayView({ care }: { readonly care: CareDay }) {
  return (
    <>
      <CardSection
        title="Уход за кожей"
        actions={
          <Link to="/care/skin" className="text-sm text-muted hover:text-ink">
            Расписание недели
          </Link>
        }
      >
        <dl className="flex flex-col gap-3">
          {CARE_PERIODS.map((period) => (
            <div key={period} className="grid gap-1 sm:grid-cols-[6rem_1fr]">
              <dt className="text-sm text-muted">{PERIOD_LABELS[period]}</dt>
              <dd>
                <StepChain steps={care.skin.find((slot) => slot.period === period)?.steps ?? []} />
              </dd>
            </div>
          ))}
        </dl>
      </CardSection>
      <CardSection title="Лекарства и витамины" description={takenSummary(care.doses)}>
        {care.doses.length ? (
          <ul aria-label="Приёмы" className="flex flex-col gap-1">
            {care.doses.map((dose) => (
              <DoseRow key={`${dose.medicineId}-${dose.time}`} dose={dose} day={care.day} />
            ))}
          </ul>
        ) : (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Pill className="size-4" />
            На этот день приёмов нет.
            <Link to="/care/medicines" className="text-ink underline">
              Добавить лекарство или витамин
            </Link>
          </p>
        )}
      </CardSection>
    </>
  );
}

function takenSummary(doses: ReadonlyArray<Dose>): string | undefined {
  if (!doses.length) {
    return undefined;
  }
  return `Выпито ${doses.filter((dose) => dose.taken).length} из ${doses.length}`;
}

function DoseRow({ dose, day }: { readonly dose: Dose; readonly day: string }) {
  const mark = useMarkIntake();
  const label = `${dose.time} ${dose.title}`;
  return (
    <li>
      <button
        type="button"
        role="checkbox"
        aria-checked={dose.taken}
        aria-label={label}
        disabled={mark.isPending}
        onClick={() =>
          mark.mutate({ medicineId: dose.medicineId, day, time: dose.time, taken: !dose.taken })
        }
        className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-raised"
      >
        <span
          className={cn(
            "flex size-5.5 shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors",
            dose.taken ? "border-success bg-success text-canvas" : "border-faint",
          )}
        >
          {dose.taken ? <Check className="size-3.5" strokeWidth={3} /> : null}
        </span>
        <span className="w-12 font-mono text-sm text-muted">{dose.time}</span>
        <span className={cn("flex-1", dose.taken && "text-muted line-through")}>
          {dose.title}
          {dose.dose ? <span className="text-muted"> · {dose.dose}</span> : null}
        </span>
      </button>
    </li>
  );
}
