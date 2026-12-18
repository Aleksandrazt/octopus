import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil, Pill, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Controller, useFieldArray, useForm } from "react-hook-form";
import { z } from "zod";

import {
  Badge,
  Button,
  Card,
  Chip,
  Confirm,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  REQUIRED,
  Select,
  Textarea,
} from "@/components/ui";
import { formatShortDay } from "@/features/diary/dates";

import { MEDICINE_KINDS, type Medicine, type MedicineDraft, type MedicineKind } from "./api";
import { CareLayout, LoadState } from "./CareLayout";
import { useDeleteMedicine, useMedicines, useSaveMedicine } from "./hooks";
import { KIND_LABELS, WEEKDAYS, weekdaysText } from "./options";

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

/** Лекарства, витамины и добавки с расписанием приёма */
export function MedicinesPage() {
  const { data: medicines, isPending, error } = useMedicines();
  const [editing, setEditing] = useState<Medicine | "new" | null>(null);
  const add = (
    <Button variant="primary" onClick={() => setEditing("new")}>
      <Plus className="size-4" />
      Добавить
    </Button>
  );

  return (
    <CareLayout actions={add}>
      <LoadState isPending={isPending} error={error} what="лекарства" />
      {medicines?.length === 0 ? (
        <EmptyState icon={Pill} action={add}>
          Добавь витамины, добавки и лекарства со временем приёма: они появятся на вкладке «Сегодня»
          и в боте, где можно отметить, что выпито.
        </EmptyState>
      ) : null}
      {medicines?.length ? (
        <ul aria-label="Лекарства" className="grid gap-3 sm:grid-cols-2">
          {medicines.map((medicine) => (
            <MedicineCard key={medicine.id} medicine={medicine} onEdit={setEditing} />
          ))}
        </ul>
      ) : null}
      {editing ? (
        <MedicineDialog
          medicine={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </CareLayout>
  );
}

function courseText(medicine: Medicine): string | null {
  const { startsOn, endsOn } = medicine;
  if (!startsOn && !endsOn) {
    return null;
  }
  const from = startsOn ? `с ${formatShortDay(startsOn)}` : "";
  const to = endsOn ? `по ${formatShortDay(endsOn)}` : "";
  return `Курс ${[from, to].filter(Boolean).join(" ")}`;
}

function MedicineCard({
  medicine,
  onEdit,
}: {
  readonly medicine: Medicine;
  readonly onEdit: (medicine: Medicine) => void;
}) {
  const remove = useDeleteMedicine();
  const course = courseText(medicine);
  return (
    <li aria-label={medicine.title}>
      <Card className="flex h-full flex-col gap-2">
        <div className="flex items-start gap-2">
          <div className="flex-1">
            <p className="font-semibold">{medicine.title}</p>
            {medicine.dose ? <p className="text-sm text-muted">{medicine.dose}</p> : null}
          </div>
          <Badge tone={medicine.kind === "medicine" ? "info" : "accent"}>
            {KIND_LABELS[medicine.kind]}
          </Badge>
          {medicine.active ? null : <Badge>не принимаю</Badge>}
        </div>
        <p className="text-sm">
          {medicine.times.length ? medicine.times.join(", ") : "время не указано"}
          <span className="text-muted"> · {weekdaysText(medicine.weekdays)}</span>
        </p>
        {course ? <p className="text-sm text-muted">{course}</p> : null}
        {medicine.notes ? <p className="text-sm text-faint">{medicine.notes}</p> : null}
        <div className="mt-auto flex justify-end gap-1">
          <IconButton label={`Изменить «${medicine.title}»`} onClick={() => onEdit(medicine)}>
            <Pencil className="size-4" />
          </IconButton>
          <Confirm
            trigger={
              <IconButton label={`Удалить «${medicine.title}»`}>
                <Trash2 className="size-4" />
              </IconButton>
            }
            title="Удалить из списка?"
            description={`«${medicine.title}» пропадёт вместе с отметками о приёме. Чтобы сохранить историю, лучше снять «Принимаю сейчас».`}
            confirmLabel="Удалить"
            onConfirm={() => remove.mutate(medicine.id)}
          />
        </div>
      </Card>
    </li>
  );
}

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

function MedicineDialog({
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
            <p role="alert" className="text-sm text-red-300">
              {errors.times.message ?? "Укажите время каждого приёма"}
            </p>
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
