import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Button, Dialog, Field, Input, REQUIRED, Textarea } from "@/components/ui";
import { today } from "@/lib/dates";

import type { Prescription, PrescriptionDraft } from "./api";
import { useSavePrescription } from "./hooks";
import { PendingPhotos } from "./PrescriptionPhotos";

/** Ограничения совпадают с CreatePrescription в services/care/schema/prescription.py */
const prescriptionSchema = z.object({
  title: z.string().trim().min(1, REQUIRED).max(200, "Слишком длинное название"),
  doctor: z.string().trim().max(200, "Слишком длинно"),
  issuedOn: z.string().min(1, REQUIRED),
  instructions: z.string().trim().max(20_000, "Слишком длинный текст"),
});

type PrescriptionValues = z.infer<typeof prescriptionSchema>;

function initialValues(prescription: Prescription | null): PrescriptionValues {
  return {
    title: prescription?.title ?? "",
    doctor: prescription?.doctor ?? "",
    issuedOn: prescription?.issuedOn ?? today(),
    instructions: prescription?.instructions ?? "",
  };
}

function toDraft(values: PrescriptionValues): PrescriptionDraft {
  return {
    title: values.title,
    doctor: values.doctor || null,
    issuedOn: values.issuedOn,
    instructions: values.instructions || null,
  };
}

interface PrescriptionDialogProps {
  readonly prescription: Prescription | null;
  readonly onClose: () => void;
  readonly onSaved?: (id: string) => void;
}

/** Создание и правка назначения; фото сохранённого назначения меняются на его странице */
export function PrescriptionDialog({ prescription, onClose, onSaved }: PrescriptionDialogProps) {
  const save = useSavePrescription();
  const [files, setFiles] = useState<File[]>([]);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<PrescriptionValues>({
    resolver: zodResolver(prescriptionSchema),
    defaultValues: initialValues(prescription),
  });

  const submit = handleSubmit(async (values) => {
    try {
      const id = await save.mutateAsync({ id: prescription?.id, draft: toDraft(values), files });
      onClose();
      onSaved?.(id);
    } catch {
      // Уведомление об ошибке уже показала мутация
    }
  });

  return (
    <Dialog
      open
      size="wide"
      onOpenChange={(open) => !open && !isSubmitting && onClose()}
      title={prescription ? prescription.title : "Новое назначение"}
    >
      <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)} noValidate>
        <Field label="Что лечим" required error={errors.title?.message}>
          {(control) => (
            <Input {...control} {...register("title")} placeholder="Ангина" autoFocus />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-[1fr_11rem]">
          <Field label="Врач" error={errors.doctor?.message}>
            {(control) => (
              <Input {...control} {...register("doctor")} placeholder="Терапевт, клиника" />
            )}
          </Field>
          <Field label="Дата приёма" required error={errors.issuedOn?.message}>
            {(control) => <Input {...control} type="date" {...register("issuedOn")} />}
          </Field>
        </div>
        <Field label="Как лечиться" error={errors.instructions?.message}>
          {(control) => (
            <Textarea
              {...control}
              {...register("instructions")}
              rows={8}
              placeholder="Что принимать, сколько дней, когда прийти снова"
            />
          )}
        </Field>
        {prescription ? null : (
          <PendingPhotos files={files} onChange={setFiles} disabled={isSubmitting} />
        )}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={isSubmitting}>
            Отмена
          </Button>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? "Сохраняю…" : "Сохранить"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
