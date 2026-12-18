import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, X } from "lucide-react";
import { Controller, useFieldArray, useForm } from "react-hook-form";
import { z } from "zod";

import {
  Button,
  Chip,
  Dialog,
  Field,
  IconButton,
  InlineNotice,
  Input,
  REQUIRED,
  Select,
  Textarea,
} from "@/components/ui";
import { WEEKDAYS } from "@/lib/weekdays";

import { MEDICINE_KINDS, type Medicine, type MedicineDraft, type MedicineKind } from "./api";
import { useSaveMedicine } from "./hooks";
import { KIND_LABELS } from "./options";

/** Ограничения совпадают с CreateMedicine в services/care/schema/medicine.py */
const MAX_TIMES = 12;
const medicineSchema = z
  .object({
    title: z.string().trim().min(1, REQUIRED).max(200, "Слишком длинное название"),
    kind: z.enum(MEDICINE_KINDS),
    dose: z.string().trim().max(200, "Слишком длинно"),
    notes: z.string(),
    times: z
      .array(z.object({ value: z.string().regex(/^\d{2}:\d{2}$/, "Укажите время") }))
      .max(MAX_TIMES, "Слишком много приёмов"),
    weekdays: z.array(z.number().int()),
    startsOn: z.string(),
    endsOn: z.string(),
    active: z.boolean(),
  })
  .refine(({ startsOn, endsOn }) => !startsOn || !endsOn || endsOn >= startsOn, {
    message: "Курс не может закончиться раньше, чем начался",
    path: ["endsOn"],
  });
type MedicineValues = z.infer<typeof medicineSchema>;
function initialValues(medicine: Medicine | null): MedicineValues {
  return {
    title: medicine?.title ?? "",
    kind: medicine?.kind ?? "vitamin",
    dose: medicine?.dose ?? "",
    notes: medicine?.notes ?? "",
    times: (medicine?.times ?? ["09:00"]).map((value) => ({ value })),
    weekdays: [...(medicine?.weekdays ?? [])],
    startsOn: medicine?.startsOn ?? "",
    endsOn: medicine?.endsOn ?? "",
    active: medicine?.active ?? true,
  };
}
function toDraft(values: MedicineValues): MedicineDraft {
  return {
    title: values.title,
    kind: values.kind,
    dose: values.dose || null,
    notes: values.notes.trim() || null,
    times: values.times.map(({ value }) => value),
    // Все семь дней — то же, что «каждый день»
    weekdays: values.weekdays.length === WEEKDAYS.length ? [] : values.weekdays,
    startsOn: values.startsOn || null,
    endsOn: values.endsOn || null,
    active: values.active,
  };
}
export function MedicineDialog({
  medicine,
  onClose,
}: {
  readonly medicine: Medicine | null;
  readonly onClose: () => void;
}) {
  const save = useSaveMedicine();
  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<MedicineValues>({
    resolver: zodResolver(medicineSchema),
    defaultValues: initialValues(medicine),
  });
  const times = useFieldArray({ control, name: "times" });

  const submit = handleSubmit(async (values) => {
    try {
      await save.mutateAsync({ id: medicine?.id, draft: toDraft(values) });
      onClose();
    } catch {
      // Уведомление об ошибке уже показала мутация
    }
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={medicine ? medicine.title : "Новое лекарство или витамин"}
    >
      <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)} noValidate>
        <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
          <Field label="Название" required error={errors.title?.message}>
            {(control) => (
              <Input {...control} {...register("title")} placeholder="Витамин D" autoFocus />
            )}
          </Field>
          <Field label="Что это">
            {(control) => (
              <Select {...control} {...register("kind")}>
                {MEDICINE_KINDS.map((kind: MedicineKind) => (
                  <option key={kind} value={kind}>
                    {KIND_LABELS[kind]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <Field label="Дозировка" error={errors.dose?.message}>
          {(control) => (
            <Input {...control} {...register("dose")} placeholder="1 капсула во время еды" />
          )}
        </Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">Время приёма</legend>
          <ul className="flex flex-wrap gap-2">
            {times.fields.map((field, index) => (
              <li key={field.id} className="flex items-center gap-1">
                <Input
                  type="time"
                  aria-label={`Приём ${index + 1}`}
                  {...register(`times.${index}.value`)}
                  className="w-28"
                />
                <IconButton label={`Убрать приём ${index + 1}`} onClick={() => times.remove(index)}>
                  <X className="size-4" />
                </IconButton>
              </li>
            ))}
          </ul>
          {errors.times ? (
            <InlineNotice>{errors.times.message ?? "Укажите время каждого приёма"}</InlineNotice>
          ) : null}
          {times.fields.length < MAX_TIMES ? (
            <Button className="self-start" onClick={() => times.append({ value: "21:00" })}>
              <Plus className="size-4" />
              Ещё приём
            </Button>
          ) : null}
        </fieldset>
        <Controller
          control={control}
          name="weekdays"
          render={({ field }) => (
            <div role="group" aria-label="Дни недели" className="flex flex-col gap-2">
              <span className="text-sm font-medium">
                Дни недели <span className="font-normal text-muted">· ничего — каждый день</span>
              </span>
              <div className="flex flex-wrap gap-1">
                {WEEKDAYS.map(({ value, short }) => (
                  <Chip
                    key={value}
                    pressed={field.value.includes(value)}
                    onClick={() =>
                      field.onChange(
                        field.value.includes(value)
                          ? field.value.filter((day) => day !== value)
                          : [...field.value, value].sort(),
                      )
                    }
                  >
                    {short}
                  </Chip>
                ))}
              </div>
            </div>
          )}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Начало курса">
            {(control) => <Input {...control} type="date" {...register("startsOn")} />}
          </Field>
          <Field label="Конец курса" error={errors.endsOn?.message}>
            {(control) => <Input {...control} type="date" {...register("endsOn")} />}
          </Field>
        </div>
        <Field label="Заметки">
          {(control) => (
            <Textarea {...control} {...register("notes")} rows={2} placeholder="Запивать водой" />
          )}
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" {...register("active")} />
          Принимаю сейчас
        </label>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Отмена</Button>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            Сохранить
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
