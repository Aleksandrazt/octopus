import { ArrowDown, ArrowUp, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { useId, useState } from "react";

import { Button, Card, Dialog, IconButton, Input } from "@/components/ui";
import { cn } from "@/lib/cn";
import { WEEKDAYS } from "@/lib/weekdays";

import { CARE_PERIODS, type CarePeriod, type CareSlot } from "./api";
import { CareLayout, LoadState } from "./CareLayout";
import { useProducts, useReplaceSteps, useSchedule } from "./hooks";
import { PERIOD_LABELS, productTitles, weekdayShort } from "./options";
import { ProductsSection } from "./ProductsSection";
import { StepChain } from "./StepChain";

/** Расписание ухода за кожей на неделю: день, утро и вечер, как в заметке с уходом */
export function SkinPage() {
  const { data: slots, isPending, error } = useSchedule();
  const [editing, setEditing] = useState<CareSlot | null>(null);

  return (
    <CareLayout>
      <Card padding="none">
        {/* На узком экране день идёт блоком: утро и вечер друг под другом с подписями */}
        <div className="sm:overflow-x-auto">
          <table className="w-full text-sm max-sm:block sm:min-w-[640px]">
            <caption className="px-4 pt-4 text-left text-base font-semibold max-sm:block">
              Расписание ухода
            </caption>
            <thead className="max-sm:sr-only">
              <tr className="border-b border-line text-left text-muted">
                <th scope="col" className="w-16 px-4 py-3 font-medium">
                  День
                </th>
                {CARE_PERIODS.map((period) => (
                  <th key={period} scope="col" className="px-4 py-3 font-medium">
                    {PERIOD_LABELS[period]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="max-sm:block">
              {slots
                ? WEEKDAYS.map(({ value }) => (
                    <tr
                      key={value}
                      className="border-b border-line/60 last:border-0 max-sm:block max-sm:py-1"
                    >
                      <th
                        scope="row"
                        className="px-4 py-3 text-left align-top font-semibold max-sm:block max-sm:pb-0"
                      >
                        {weekdayShort(value)}
                      </th>
                      {CARE_PERIODS.map((period) => (
                        <SlotCell
                          key={period}
                          slot={findSlot(slots, value, period)}
                          onEdit={setEditing}
                        />
                      ))}
                    </tr>
                  ))
                : null}
            </tbody>
          </table>
        </div>
        <div className="px-4 pb-4">
          <LoadState isPending={isPending} error={error} what="расписание" />
        </div>
      </Card>
      <ProductsSection />
      {editing ? <SlotEditor slot={editing} onClose={() => setEditing(null)} /> : null}
    </CareLayout>
  );
}

function findSlot(slots: ReadonlyArray<CareSlot>, weekday: number, period: CarePeriod): CareSlot {
  return (
    slots.find((slot) => slot.weekday === weekday && slot.period === period) ?? {
      weekday,
      period,
      steps: [],
    }
  );
}

function slotTitle(slot: CareSlot): string {
  return `${weekdayShort(slot.weekday)}, ${PERIOD_LABELS[slot.period].toLowerCase()}`;
}

function SlotCell({
  slot,
  onEdit,
}: {
  readonly slot: CareSlot;
  readonly onEdit: (slot: CareSlot) => void;
}) {
  return (
    <td className="group px-4 py-3 align-top max-sm:block max-sm:py-2">
      <div className="flex items-start gap-2">
        <div className="flex-1">
          {/* Подпись столбца для узкого экрана, где шапка таблицы скрыта */}
          <span aria-hidden className="mb-0.5 block text-xs text-muted sm:hidden">
            {PERIOD_LABELS[slot.period]}
          </span>
          <StepChain steps={slot.steps} />
        </div>
        <IconButton
          size="sm"
          label={`Изменить уход: ${slotTitle(slot)}`}
          className="md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100"
          onClick={() => onEdit(slot)}
        >
          <Pencil className="size-3.5" />
        </IconButton>
      </div>
    </td>
  );
}

interface DraftStep {
  readonly key: string;
  readonly title: string;
  readonly accent: boolean;
}

function SlotEditor({ slot, onClose }: { readonly slot: CareSlot; readonly onClose: () => void }) {
  const replace = useReplaceSteps();
  const { data: products = [] } = useProducts();
  const productsId = useId();
  const [steps, setSteps] = useState<DraftStep[]>(() =>
    slot.steps.map(({ id, title, accent }) => ({ key: id, title, accent })),
  );

  const change = (index: number, changes: Partial<DraftStep>) =>
    setSteps((current) =>
      current.map((step, at) => (at === index ? { ...step, ...changes } : step)),
    );
  const move = (index: number, shift: number) =>
    setSteps((current) => {
      const next = [...current];
      const [step] = next.splice(index, 1);
      if (step) {
        next.splice(index + shift, 0, step);
      }
      return next;
    });
  const remove = (index: number) => setSteps((current) => current.filter((_, at) => at !== index));
  const add = () =>
    setSteps((current) => [...current, { key: crypto.randomUUID(), title: "", accent: false }]);

  const save = async () => {
    const filled = steps
      .map(({ title, accent }) => ({ title: title.trim(), accent }))
      .filter(({ title }) => title);
    try {
      await replace.mutateAsync({ weekday: slot.weekday, period: slot.period, steps: filled });
      onClose();
    } catch {
      // Уведомление об ошибке уже показала мутация; окно остаётся открытым для правки
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Уход: ${slotTitle(slot)}`}
      description="Шаги по порядку: средство можно выбрать из библиотеки или ввести вручную. Звёздочка выделяет особое средство дня, например ретинол."
    >
      <div className="flex flex-col gap-3">
        <ol className="flex flex-col gap-2">
          {steps.map((step, index) => (
            <li key={step.key} className="flex items-center gap-1">
              <span className="w-5 text-right text-sm text-faint">{index + 1}.</span>
              <Input
                aria-label={`Шаг ${index + 1}`}
                value={step.title}
                maxLength={200}
                placeholder="Bioderma"
                list={productsId}
                onChange={(event) => change(index, { title: event.target.value })}
                className={cn("flex-1", step.accent && "font-semibold")}
              />
              <IconButton
                label={`Выделить шаг ${index + 1}`}
                aria-pressed={step.accent}
                onClick={() => change(index, { accent: !step.accent })}
              >
                <Star
                  className={cn("size-4", step.accent && "fill-section-care text-section-care")}
                />
              </IconButton>
              <IconButton
                label={`Поднять шаг ${index + 1}`}
                disabled={index === 0}
                onClick={() => move(index, -1)}
              >
                <ArrowUp className="size-4" />
              </IconButton>
              <IconButton
                label={`Опустить шаг ${index + 1}`}
                disabled={index === steps.length - 1}
                onClick={() => move(index, 1)}
              >
                <ArrowDown className="size-4" />
              </IconButton>
              <IconButton label={`Удалить шаг ${index + 1}`} onClick={() => remove(index)}>
                <Trash2 className="size-4" />
              </IconButton>
            </li>
          ))}
        </ol>
        {/* Средства из библиотеки ухода: выбираются из подсказок или вводятся вручную */}
        <datalist id={productsId}>
          {productTitles(products).map((title) => (
            <option key={title} value={title} />
          ))}
        </datalist>
        <Button className="self-start" onClick={add}>
          <Plus className="size-4" />
          Добавить шаг
        </Button>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="primary" disabled={replace.isPending} onClick={() => void save()}>
            Сохранить
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
