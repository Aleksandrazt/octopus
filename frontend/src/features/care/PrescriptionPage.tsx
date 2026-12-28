import { ArrowLeft, CalendarDays, Pencil, Stethoscope, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { CardSection, Confirm, IconButton } from "@/components/ui";
import { formatShortDay } from "@/lib/dates";

import type { Prescription } from "./api";
import { CareLayout, LoadState } from "./CareLayout";
import { useDeletePrescription, usePrescription } from "./hooks";
import { PrescriptionDialog } from "./PrescriptionForm";
import { PrescriptionPhotos } from "./PrescriptionPhotos";

/** Назначение врача: как лечиться и фотографии бумажки */
export function PrescriptionPage() {
  const { prescriptionId = "" } = useParams();
  const { data: prescription, isPending, error } = usePrescription(prescriptionId);

  return (
    <CareLayout>
      <Link
        to="/care/prescriptions"
        className="flex items-center gap-1 self-start text-sm text-muted hover:text-ink"
      >
        <ArrowLeft className="size-4" />К назначениям
      </Link>
      <LoadState isPending={isPending} error={error} what="назначение" />
      {prescription ? <PrescriptionView prescription={prescription} /> : null}
    </CareLayout>
  );
}

function PrescriptionView({ prescription }: { readonly prescription: Prescription }) {
  const [editing, setEditing] = useState(false);
  const remove = useDeletePrescription();
  const navigate = useNavigate();

  return (
    <article aria-label={prescription.title} className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-2xl font-semibold break-words">{prescription.title}</h2>
          <p className="mt-1 flex flex-wrap gap-3 text-sm text-muted">
            <span className="flex items-center gap-1">
              <CalendarDays className="size-4" />
              {formatShortDay(prescription.issuedOn)}
            </span>
            {prescription.doctor ? (
              <span className="flex items-center gap-1">
                <Stethoscope className="size-4" />
                {prescription.doctor}
              </span>
            ) : null}
          </p>
        </div>
        <IconButton label="Изменить назначение" onClick={() => setEditing(true)}>
          <Pencil className="size-4" />
        </IconButton>
        <Confirm
          trigger={
            <IconButton label="Удалить назначение">
              <Trash2 className="size-4" />
            </IconButton>
          }
          title="Удалить назначение?"
          subject={prescription.title}
          description="Удалится вместе с фотографиями, вернуть их будет нельзя."
          confirmLabel="Удалить"
          onConfirm={() =>
            remove.mutate(prescription.id, {
              onSuccess: () => void navigate("/care/prescriptions"),
            })
          }
        />
      </header>
      <CardSection title="Как лечиться">
        {prescription.instructions ? (
          <p className="break-words whitespace-pre-line">{prescription.instructions}</p>
        ) : (
          <p className="text-sm text-muted">Текст не записан.</p>
        )}
      </CardSection>
      <PrescriptionPhotos prescription={prescription} pasteDisabled={editing} />
      {editing ? (
        <PrescriptionDialog prescription={prescription} onClose={() => setEditing(false)} />
      ) : null}
    </article>
  );
}
