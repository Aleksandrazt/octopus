import { Field, Input, Select } from "@/components/ui/Field";
import { cn } from "@/lib/cn";

import { FREQUENCIES, type Frequency } from "./api";
import { FREQUENCY_LABELS, WEEKDAYS } from "./schedule";
import { EVERY_MAX, missingWeekdays, type ScheduleValues } from "./scheduleForm";

interface ScheduleFieldsProps {
  readonly values: ScheduleValues;
  readonly onChange: (values: ScheduleValues) => void;
}

/** Расписание: каждые N дней, недель по выбранным дням или месяцев */
export function ScheduleFields({ values, onChange }: ScheduleFieldsProps) {
  const update = (changes: Partial<ScheduleValues>) => onChange({ ...values, ...changes });
  const toggleDay = (value: number) =>
    update({
      weekdays: values.weekdays.includes(value)
        ? values.weekdays.filter((day) => day !== value)
        : [...values.weekdays, value],
    });

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line p-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Каждые" hint="1 — каждый день, неделю или месяц">
          {(control) => (
            <Input
              {...control}
              type="number"
              min={1}
              max={EVERY_MAX}
              value={values.every}
              onChange={(event) => update({ every: event.target.value })}
            />
          )}
        </Field>
        <Field label="Единица">
          {(control) => (
            <Select
              {...control}
              value={values.frequency}
              onChange={(event) => update({ frequency: event.target.value as Frequency })}
            >
              {FREQUENCIES.map((frequency) => (
                <option key={frequency} value={frequency}>
                  {FREQUENCY_LABELS[frequency]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      {values.frequency === "weekly" ? (
        <div role="group" aria-label="Дни недели" className="flex flex-wrap gap-1">
          {WEEKDAYS.map(({ value, short }) => (
            <button
              key={value}
              type="button"
              aria-pressed={values.weekdays.includes(value)}
              onClick={() => toggleDay(value)}
              className={cn(
                "h-7 w-9 rounded-md border text-xs transition-colors",
                values.weekdays.includes(value)
                  ? "border-accent bg-accent/20 text-ink"
                  : "border-line text-muted hover:bg-raised",
              )}
            >
              {short}
            </button>
          ))}
        </div>
      ) : null}
      {missingWeekdays(values) ? <p className="text-xs text-red-300">Выберите дни недели</p> : null}
    </div>
  );
}
