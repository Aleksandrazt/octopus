import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Button, Field, Input, REQUIRED, Textarea } from "@/components/ui";

import type { HallDraft } from "./api";

/** Ограничения совпадают с CreateHall в services/museum/schema/hall.py */
const HALL_TITLE_MAX = 200;
const HALL_DESCRIPTION_MAX = 5000;

const hallSchema = z.object({
  title: z.string().trim().min(1, REQUIRED).max(HALL_TITLE_MAX, "Слишком длинное название"),
  description: z.string().max(HALL_DESCRIPTION_MAX, "Слишком длинное описание"),
});

type HallValues = z.infer<typeof hallSchema>;

interface HallFormProps {
  readonly initial: HallValues;
  readonly submitLabel: string;
  readonly onCancel: () => void;
  readonly onSubmit: (draft: HallDraft) => Promise<void>;
}

/** Название и описание зала; используется при создании и правке */
export function HallForm({ initial, submitLabel, onCancel, onSubmit }: HallFormProps) {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<HallValues>({ resolver: zodResolver(hallSchema), defaultValues: initial });

  const submit = handleSubmit(async (values) => {
    try {
      await onSubmit(values);
    } catch {
      // Уведомление об ошибке уже показала мутация; форма остаётся открытой для правки
    }
  });

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)} noValidate>
      <Field label="Название" required error={errors.title?.message}>
        {(control) => (
          <Input {...control} {...register("title")} placeholder="Ночные пейзажи" autoFocus />
        )}
      </Field>
      <Field label="Описание" error={errors.description?.message}>
        {(control) => (
          <Textarea
            {...control}
            {...register("description")}
            rows={3}
            placeholder="О чём этот зал и почему эти работы вместе"
          />
        )}
      </Field>
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>Отмена</Button>
        <Button type="submit" variant="primary" disabled={isSubmitting}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
