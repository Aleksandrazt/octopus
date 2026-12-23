import type { UseFormReturn } from "react-hook-form";

import { Field, Textarea } from "@/components/ui/Field";
import { cn } from "@/lib/cn";

import type { FormValues } from "./itemValues";

interface NotesFieldProps {
  readonly form: UseFormReturn<FormValues>;
  readonly hint?: string;
  readonly className?: string;
}

/** Заметки позиции одним текстом: мысли по ходу и впечатления после */
export function NotesField({ form, hint, className }: NotesFieldProps) {
  return (
    <Field label="Заметки" hint={hint}>
      {(props) => (
        // Поле растёт по тексту, чтобы длинные заметки не прятались за прокруткой
        <Textarea
          {...props}
          {...form.register("comment")}
          className={cn("field-sizing-content max-h-[60vh] min-h-28", className)}
        />
      )}
    </Field>
  );
}
