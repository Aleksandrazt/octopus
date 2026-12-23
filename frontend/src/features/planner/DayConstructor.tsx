import { BookmarkPlus, Eraser, Plus, Repeat, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Button, IconButton } from "@/components/ui/Button";
import type { NewItem } from "./api";
import { useCreateItem, useCreateRoutine, useCreateTemplate, useDayPlan } from "./hooks";
import { plannedKey, plannedKeys } from "./planned";
import { ItemFields } from "./ItemFields";
import { EMPTY_VALUES, fromDraft, toDraft, validateItem, type ItemErrors } from "./itemForm";
import { isoWeekday, SOURCE_LABELS } from "./schedule";
import { ScheduleFields } from "./ScheduleFields";
import { toSchedule, weeklySchedule, type ScheduleValues } from "./scheduleForm";
import { SuggestionList, type Prefill } from "./SuggestionList";

interface Picked {
  readonly source: NewItem["source"];
  readonly sourceRef: string;
}

interface Repeat extends ScheduleValues {
  readonly enabled: boolean;
}

function initialRepeat(day: string): Repeat {
  return { enabled: false, ...weeklySchedule(isoWeekday(day)) };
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
  // Нажатую подсказку считаем добавленной сразу, чтобы второй клик не дублировал дело
  const [adding, setAdding] = useState<ReadonlySet<string>>(new Set());
  const planned = new Set([...plannedKeys(useDayPlan(day).data?.items ?? []), ...adding]);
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

  const quickAdd = (prefill: Prefill) => {
    const key = plannedKey(prefill);
    setAdding((current) => new Set(current).add(key));
    createItem.mutate(
      { ...prefill, day },
      {
        onSuccess: () => toast.success(`В плане: ${prefill.title}`),
        onSettled: () =>
          setAdding((current) => {
            const next = new Set(current);
            next.delete(key);
            return next;
          }),
      },
    );
  };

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
    const schedule = toSchedule(repeat);
    setErrors(found);
    if (Object.keys(found).length > 0 || (repeat.enabled && schedule === null)) {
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
    if (repeat.enabled && schedule !== null) {
      createRoutine.mutate({ ...draft, ...schedule, startDate: day }, { onError: restore });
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
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={repeat.enabled}
            onChange={(event) => setRepeat({ ...repeat, enabled: event.target.checked })}
            className="size-4 accent-accent"
          />
          Повторять, пока не удалю
        </label>
        {repeat.enabled ? (
          <ScheduleFields
            values={repeat}
            onChange={(schedule) => setRepeat({ ...repeat, ...schedule })}
          />
        ) : null}
        <div className="flex justify-end gap-2">
          <IconButton label="Очистить" onClick={reset} disabled={pending}>
            <Eraser className="size-4" />
          </IconButton>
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
      <SuggestionList onPick={pick} onQuickAdd={quickAdd} planned={planned} />
    </section>
  );
}
