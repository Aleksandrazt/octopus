import { zodResolver } from "@hookform/resolvers/zod";
import { Dices } from "lucide-react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { SERVICES, type ServiceName } from "@/api/services";
import { Button, IconButton } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { cn } from "@/lib/cn";
import { errorText } from "@/lib/errors";

import { SECRET_KINDS, type Secret, type SecretDraft } from "./api";
import { useCreateSecret, useUpdateSecret } from "./hooks";
import { KIND_VIEWS } from "./kinds";

/** Ограничения совпадают с CreateSecret в services/credentials/schema/secret.py */
const NAME_MAX = 200;
const VALUE_MAX = 64 * 1024;
const KEY_PATTERN = /^[a-z0-9][a-z0-9_.-]{0,199}$/;
const GENERATED_LENGTH = 24;
/** Адрес становится ссылкой в карточке, поэтому допускаем только веб-адреса */
const URL_PROTOCOL = /^https?$/;
const URL_ERROR = "Адрес должен начинаться с http:// или https://";
const GENERATED_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_=+";

function formSchema(valueRequired: boolean) {
  const value = z.string().max(VALUE_MAX, "Слишком длинное значение");
  return z.object({
    name: z.string().trim().min(1, "Укажи название").max(NAME_MAX),
    kind: z.enum(SECRET_KINDS),
    username: z.string().trim(),
    url: z
      .string()
      .trim()
      .pipe(z.union([z.literal(""), z.url({ protocol: URL_PROTOCOL, error: URL_ERROR })])),
    notes: z.string(),
    key: z
      .string()
      .trim()
      .regex(KEY_PATTERN, "Латиница в нижнем регистре, цифры, «.», «_» и «-»")
      .or(z.literal("")),
    value: valueRequired ? value.min(1, "Укажи значение") : value,
    allowedServices: z.array(z.enum(SERVICES)),
  });
}

type FormValues = z.infer<ReturnType<typeof formSchema>>;

const EMPTY_FORM: FormValues = {
  name: "",
  kind: "password",
  username: "",
  url: "",
  notes: "",
  key: "",
  value: "",
  allowedServices: [],
};

function toFormValues(secret: Secret): FormValues {
  return {
    name: secret.name,
    kind: secret.kind,
    username: secret.username ?? "",
    url: secret.url ?? "",
    notes: secret.notes ?? "",
    key: secret.key ?? "",
    value: "",
    allowedServices: SERVICES.filter((service) => secret.allowedServices.includes(service)),
  };
}

function toDraft({ value: _value, ...values }: FormValues): SecretDraft {
  return {
    ...values,
    username: values.username || null,
    url: values.url || null,
    notes: values.notes || null,
    key: values.key || null,
  };
}

function generatePassword(): string {
  const bytes = crypto.getRandomValues(new Uint32Array(GENERATED_LENGTH));
  return Array.from(bytes, (byte) => GENERATED_ALPHABET[byte % GENERATED_ALPHABET.length]).join("");
}

interface SecretFormProps {
  readonly defaultValues: FormValues;
  readonly valueRequired: boolean;
  readonly submitLabel: string;
  readonly onSubmit: (values: FormValues) => Promise<void>;
}

function SecretForm({ defaultValues, valueRequired, submitLabel, onSubmit }: SecretFormProps) {
  const {
    register,
    handleSubmit,
    setValue,
    control,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(formSchema(valueRequired)), defaultValues });
  const allowed = useWatch({ control, name: "allowedServices" });

  const toggleService = (service: ServiceName) =>
    setValue(
      "allowedServices",
      allowed.includes(service)
        ? allowed.filter((item) => item !== service)
        : [...allowed, service],
    );

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
        <Field label="Название" error={errors.name?.message}>
          {(control) => (
            <Input
              autoFocus
              placeholder="GitHub, OpenAI, Telegram…"
              {...control}
              {...register("name")}
            />
          )}
        </Field>
        <Field label="Вид">
          {(control) => (
            <Select {...control} {...register("kind")}>
              {SECRET_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {KIND_VIEWS[kind].label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Логин">
          {(control) => <Input autoComplete="off" {...control} {...register("username")} />}
        </Field>
        <Field label="Адрес" error={errors.url?.message}>
          {(control) => <Input placeholder="https://" {...control} {...register("url")} />}
        </Field>
      </div>
      <Field
        label="Значение"
        error={errors.value?.message}
        hint={valueRequired ? undefined : "Оставь пустым, чтобы не менять сохранённое значение"}
      >
        {(control) => (
          <div className="flex gap-1">
            <Textarea
              className="min-h-9 font-mono"
              rows={1}
              autoComplete="off"
              spellCheck={false}
              {...control}
              {...register("value")}
            />
            <IconButton
              label="Сгенерировать пароль"
              onClick={() => setValue("value", generatePassword(), { shouldValidate: true })}
            >
              <Dices className="size-4" />
            </IconButton>
          </div>
        )}
      </Field>
      <Field
        label="Машинный ключ"
        error={errors.key?.message}
        hint="По нему значение получают разрешённые сервисы, например openai.api_key"
      >
        {(control) => <Input className="font-mono" {...control} {...register("key")} />}
      </Field>
      <Field label="Доступ сервисам">
        {(_control, labelId) => (
          <div role="group" aria-labelledby={labelId} className="flex flex-wrap gap-1.5">
            {SERVICES.map((service) => (
              <button
                key={service}
                type="button"
                aria-pressed={allowed.includes(service)}
                onClick={() => toggleService(service)}
                className={cn(
                  "rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                  allowed.includes(service)
                    ? "border-accent bg-accent/20 text-ink"
                    : "border-line text-muted hover:text-ink",
                )}
              >
                {service}
              </button>
            ))}
          </div>
        )}
      </Field>
      <Field label="Заметки">{(control) => <Textarea {...control} {...register("notes")} />}</Field>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={isSubmitting}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

interface DialogControl {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function CreateSecretDialog({
  onCreated,
  ...control
}: DialogControl & { readonly onCreated: (id: string) => void }) {
  const create = useCreateSecret();
  const submit = async (values: FormValues) => {
    try {
      const id = await create.mutateAsync({ ...toDraft(values), value: values.value });
      toast.success("Запись сохранена");
      control.onOpenChange(false);
      onCreated(id);
    } catch (error) {
      toast.error(errorText(error, "Не удалось сохранить"));
    }
  };
  return (
    <Dialog {...control} title="Новая запись" description="Значение шифруется на сервере">
      <SecretForm
        defaultValues={EMPTY_FORM}
        valueRequired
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
      await update.mutateAsync({ ...toDraft(values), value: values.value || undefined });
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
        valueRequired={false}
        submitLabel="Сохранить"
        onSubmit={submit}
      />
    </Dialog>
  );
}
