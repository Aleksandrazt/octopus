import { Pencil, Pill, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import {
  ActionButton,
  Badge,
  Button,
  Card,
  Confirm,
  EmptyState,
  IconButton,
} from "@/components/ui";
import { formatShortDay } from "@/lib/dates";

import type { Medicine } from "./api";
import { CareLayout, LoadState } from "./CareLayout";
import { useDeleteMedicine, useMedicines } from "./hooks";
import { KIND_LABELS, weekdaysText } from "./options";
import { MedicineDialog } from "./MedicineDialog";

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
    <CareLayout
      actions={
        <ActionButton
          variant="primary"
          icon={Plus}
          label="Добавить"
          onClick={() => setEditing("new")}
        />
      }
    >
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
            subject={medicine.title}
            description="Пропадёт вместе с отметками о приёме. Чтобы сохранить историю, лучше снять «Принимаю сейчас»."
            confirmLabel="Удалить"
            onConfirm={() => remove.mutate(medicine.id)}
          />
        </div>
      </Card>
    </li>
  );
}
