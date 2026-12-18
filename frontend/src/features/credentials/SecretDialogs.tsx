import { toast } from "sonner";

import { Dialog } from "@/components/ui/Dialog";
import { errorText } from "@/lib/errors";

import { kindHasValue, type Secret } from "./api";
import { useCreateSecret, useUpdateSecret } from "./hooks";
import { SecretForm } from "./SecretForm";
import { EMPTY_FORM, type FormValues, toDraft, toFormValues, valueOf } from "./secretFormModel";

interface DialogControl {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function CreateSecretDialog({
  onCreated,
  group = "",
  ...control
}: DialogControl & {
  readonly onCreated: (id: string) => void;
  /** Группа, в которую добавляют запись из шапки группы */
  readonly group?: string;
}) {
  const create = useCreateSecret();
  const submit = async (values: FormValues) => {
    try {
      const id = await create.mutateAsync({ ...toDraft(values), value: valueOf(values) });
      toast.success("Запись сохранена");
      control.onOpenChange(false);
      onCreated(id);
    } catch (error) {
      toast.error(errorText(error, "Не удалось сохранить"));
    }
  };
  return (
    <Dialog {...control} title={group ? `Новая запись в «${group}»` : "Новая запись"}>
      <SecretForm
        defaultValues={{ ...EMPTY_FORM, group }}
        hasStoredValue={false}
        submitLabel="Сохранить"
        onSubmit={submit}
      />
    </Dialog>
  );
}

export function EditSecretDialog({
  secret,
  ...control
}: DialogControl & { readonly secret: Secret }) {
  const update = useUpdateSecret(secret.id);
  const submit = async (values: FormValues) => {
    try {
      await update.mutateAsync({ ...toDraft(values), value: valueOf(values) || undefined });
      toast.success("Изменения сохранены");
      control.onOpenChange(false);
    } catch (error) {
      toast.error(errorText(error, "Не удалось сохранить"));
    }
  };
  return (
    <Dialog {...control} title="Изменить запись" description={secret.name}>
      <SecretForm
        defaultValues={toFormValues(secret)}
        hasStoredValue={kindHasValue(secret.kind)}
        submitLabel="Сохранить"
        onSubmit={submit}
      />
    </Dialog>
  );
}
