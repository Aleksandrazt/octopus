import { BookmarkPlus, Plus, Repeat, X } from "lucide-react";
import { useState, type FormEvent } from "react";

import { Button, IconButton } from "@/components/ui/Button";
import { Field, Input, Select } from "@/components/ui/Field";
import { cn } from "@/lib/cn";

import { FREQUENCIES, type Frequency, type NewItem } from "./api";
import { useCreateItem, useCreateRoutine, useCreateTemplate } from "./hooks";
import { ItemFields } from "./ItemFields";
import { EMPTY_VALUES, fromDraft, toDraft, validateItem, type ItemErrors } from "./itemForm";
import { FREQUENCY_LABELS, isoWeekday, SOURCE_LABELS, WEEKDAYS } from "./schedule";
import { SuggestionList, type Prefill } from "./SuggestionList";

/** Совпадает с MAX_EVERY в services/planner/schema/plan.py */
const EVERY_MAX = 365;

interface Picked {
  readonly source: NewItem["source"];
  readonly sourceRef: string;
}

interface Repeat {
  readonly enabled: boolean;
  readonly frequency: Frequency;
  readonly every: string;
  readonly weekdays: ReadonlyArray<number>;
}

function initialRepeat(day: string): Repeat {
  return { enabled: false, frequency: "weekly", every: "1", weekdays: [isoWeekday(day)] };
}

/**
 * Конструктор дня: форма дела, которую можно заполнить вручную или подсказкой из трекера
 * и публикаций. С отметкой «Повторять» вместо дела создаётся регулярное дело
 */
export function DayConstructor({ day }: { readonly day: string }) {
  const [values, setValues] = useState(EMPTY_VALUES);
  const [errors, setErrors] = useState<ItemErrors>({});
  const [picked, setPicked] = useState<Picked | null>(null);
  const [repeat, setRepeat] = useState(() => initialRepeat(day));
  const createItem = useCreateItem();
  const createRoutine = useCreateRoutine();
  const createTemplate = useCreateTemplate();
  const pending = createItem.isPending || createRoutine.isPending;

  const reset = () => {
    setValues(EMPTY_VALUES);
    setErrors({});
    setPicked(null);
    setRepeat(initialRepeat(day));
  };

  const pick = ({ source, sourceRef, ...draft }: Prefill) => {
    // Подсказка из раздела меняет только название, своя заготовка — все поля
    setValues((current) =>
      sourceRef === null ? fromDraft(draft) : { ...current, title: draft.title },
    );
    setErrors({});
    setPicked(sourceRef === null ? null : { source, sourceRef });
  };

  const quickAdd = (prefill: Prefill) => createItem.mutate({ ...prefill, day });

  const saveTemplate = () => {
    const found = validateItem(values);
    setErrors(found);
    if (Object.keys(found).length === 0) {
      createTemplate.mutate(toDraft(values));
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = validateItem(values);
    const every = Number(repeat.every);
    const repeatInvalid =
      repeat.enabled &&
      (!Number.isInteger(every) ||
        every < 1 ||
        every > EVERY_MAX ||
        (repeat.frequency === "weekly" && repeat.weekdays.length === 0));
    setErrors(found);
    if (Object.keys(found).length > 0 || repeatInvalid) {
      return;
    }
    const draft = toDraft(values);
    // Форма очищается сразу, чтобы следующую подсказку можно было выбрать, пока идёт
    // сохранение; при ошибке введённое возвращается
    const snapshot = { values, picked, repeat };
    const restore = () => {
      setValues(snapshot.values);
      setPicked(snapshot.picked);
      setRepeat(snapshot.repeat);
    };
    reset();
    if (repeat.enabled) {
      createRoutine.mutate(
        {
          ...draft,
          frequency: repeat.frequency,
          every,
          weekdays: repeat.frequency === "weekly" ? repeat.weekdays : [],
          startDate: day,
        },
        { onError: restore },
      );
      return;
    }
    createItem.mutate(
      {
        ...draft,
        day,
        source: picked?.source ?? "manual",
        sourceRef: picked?.sourceRef ?? null,
      },
      { onError: restore },
    );
  };

  return (
    <section aria-label="Конструктор дня" className="flex flex-col gap-4">
      <form
        onSubmit={submit}
        className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-4"
        noValidate
      >
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">Добавить в день</h2>
          {picked ? (
            <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-raised px-2 py-0.5 text-xs text-muted">
              Из раздела «{SOURCE_LABELS[picked.source]}»
              <IconButton
                label="Не связывать с разделом"
                className="size-5"
                onClick={() => setPicked(null)}
              >
                <X className="size-3" />
              </IconButton>
            </span>
          ) : null}
        </div>
        <ItemFields
          values={values}
          errors={errors}
          onChange={(changes) => setValues((current) => ({ ...current, ...changes }))}
        />
        <RepeatFields repeat={repeat} onChange={setRepeat} />
        <div className="flex justify-end gap-2">
          <Button onClick={reset} disabled={pending}>
            Очистить
          </Button>
          <Button
            onClick={saveTemplate}
            disabled={createTemplate.isPending}
            title="Сохранить как свою заготовку, чтобы добавлять в день в один клик"
          >
            <BookmarkPlus className="size-4" />В мои
          </Button>
          <Button type="submit" variant="primary" disabled={pending}>
            {repeat.enabled ? <Repeat className="size-4" /> : <Plus className="size-4" />}
            {repeat.enabled ? "Сделать регулярным" : "Добавить"}
          </Button>
        </div>
      </form>
      <SuggestionList onPick={pick} onQuickAdd={quickAdd} />
    </section>
  );
}

interface RepeatFieldsProps {
  readonly repeat: Repeat;
  readonly onChange: (repeat: Repeat) => void;
}

/** Отметка «Повторять» и расписание: каждые N дней, недель по выбранным дням или месяцев */
function RepeatFields({ repeat, onChange }: RepeatFieldsProps) {
  const update = (changes: Partial<Repeat>) => onChange({ ...repeat, ...changes });
  const toggleDay = (value: number) =>
    update({
      weekdays: repeat.weekdays.includes(value)
        ? repeat.weekdays.filter((day) => day !== value)
        : [...repeat.weekdays, value],
    });
  const noDays = repeat.frequency === "weekly" && repeat.weekdays.length === 0;

  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={repeat.enabled}
          onChange={(event) => update({ enabled: event.target.checked })}
          className="size-4 accent-accent"
        />
        Повторять, пока не удалю
      </label>
      {repeat.enabled ? (
        <div className="flex flex-col gap-3 rounded-lg border border-line p-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Каждые" hint="1 — каждый день, неделю или месяц">
              {(control) => (
                <Input
                  {...control}
                  type="number"
                  min={1}
                  max={EVERY_MAX}
                  value={repeat.every}
                  onChange={(event) => update({ every: event.target.value })}
                />
              )}
            </Field>
            <Field label="Единица">
              {(control) => (
                <Select
                  {...control}
                  value={repeat.frequency}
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
          {repeat.frequency === "weekly" ? (
            <div role="group" aria-label="Дни недели" className="flex flex-wrap gap-1">
              {WEEKDAYS.map(({ value, short }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={repeat.weekdays.includes(value)}
                  onClick={() => toggleDay(value)}
                  className={cn(
                    "h-7 w-9 rounded-md border text-xs transition-colors",
                    repeat.weekdays.includes(value)
                      ? "border-accent bg-accent/20 text-ink"
                      : "border-line text-muted hover:bg-raised",
                  )}
                >
                  {short}
                </button>
              ))}
            </div>
          ) : null}
          {noDays ? <p className="text-xs text-red-300">Выберите дни недели</p> : null}
        </div>
      ) : null}
    </div>
  );
}
