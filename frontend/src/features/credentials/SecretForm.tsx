import { zodResolver } from "@hookform/resolvers/zod";
import { Dices } from "lucide-react";
import { useId } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { SERVICES, type ServiceName } from "@/api/services";
import { Button, IconButton } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Input, REQUIRED, Select, Textarea } from "@/components/ui/Field";
import { cn } from "@/lib/cn";
import { errorText } from "@/lib/errors";

import { kindHasValue, SECRET_KINDS, type Secret, type SecretDraft, type SecretKind } from "./api";
import { FieldsEditor } from "./FieldsEditor";
import { useCreateSecret, useSecretGroups, useUpdateSecret } from "./hooks";
import { CONNECTION_FIELD, HOST_FIELD, KIND_VIEWS, kindView, PORT_FIELD } from "./kinds";
import { parseSsh } from "./ssh";

/** Ограничения совпадают с CreateSecret в services/credentials/schema/secret.py */
const NAME_MAX = 200;
const GROUP_MAX = 100;
const FIELD_NAME_MAX = 100;
const FIELD_VALUE_MAX = 4096;
const FIELDS_MAX = 50;
const VALUE_MAX = 64 * 1024;
const KEY_PATTERN = /^[a-z0-9][a-z0-9_.-]{0,199}$/;
const GENERATED_LENGTH = 24;
/** Адрес становится ссылкой в карточке, поэтому допускаем только веб-адреса */
const URL_PROTOCOL = /^https?$/;
const URL_ERROR = "Адрес должен начинаться с http:// или https://";
const GENERATED_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_=+";

/** Сервис получает доп. поля словарём по названию, поэтому названия не повторяются */
function markRepeatedNames(fields: ReadonlyArray<{ name: string }>, context: z.RefinementCtx) {
  const seen = new Set<string>();
  fields.forEach(({ name }, index) => {
    if (name && seen.has(name)) {
      context.addIssue({
        code: "custom",
        message: "Такое поле уже есть",
        path: [index, "name"],
      });
    }
    seen.add(name);
  });
}

/** Сервис находит запись только по машинному ключу, поэтому доступ без ключа бесполезен */
function requireKeyForServices(
  values: { key: string; allowedServices: ReadonlyArray<string> },
  context: z.RefinementCtx,
) {
  if (values.allowedServices.length > 0 && !values.key) {
    context.addIssue({
      code: "custom",
      message: REQUIRED,
      path: ["key"],
    });
  }
}

/**
 * Значение нужно виду с секретом, если у записи его ещё нет; ссылке нужен адрес
 *
 * Сервер проверяет то же: ссылка хранится без значения, а при переводе из ссылки
 * в другой вид значение обязательно.
 */
function requireKindFields(
  hasStoredValue: boolean,
  values: { kind: SecretKind; url: string; value: string },
  context: z.RefinementCtx,
) {
  if (kindHasValue(values.kind)) {
    if (!hasStoredValue && !values.value) {
      context.addIssue({ code: "custom", message: REQUIRED, path: ["value"] });
    }
  } else if (!values.url) {
    context.addIssue({ code: "custom", message: REQUIRED, path: ["url"] });
  }
}

function formSchema(hasStoredValue: boolean) {
  return z
    .object({
      name: z.string().trim().min(1, REQUIRED).max(NAME_MAX),
      kind: z.enum(SECRET_KINDS),
      group: z.string().trim().max(GROUP_MAX, "Слишком длинное название группы"),
      source: z.string().trim(),
      username: z.string().trim(),
      url: z
        .string()
        .trim()
        .pipe(z.union([z.literal(""), z.url({ protocol: URL_PROTOCOL, error: URL_ERROR })])),
      notes: z.string(),
      fields: z
        .array(
          z.object({
            name: z.string().trim().min(1, REQUIRED).max(FIELD_NAME_MAX),
            value: z.string().max(FIELD_VALUE_MAX, "Слишком длинное значение поля"),
          }),
        )
        .max(FIELDS_MAX, `Не больше ${FIELDS_MAX} полей`)
        .superRefine(markRepeatedNames),
      key: z
        .string()
        .trim()
        .regex(KEY_PATTERN, "Латиница в нижнем регистре, цифры, «.», «_» и «-»")
        .or(z.literal("")),
      value: z.string().max(VALUE_MAX, "Слишком длинное значение"),
      allowedServices: z.array(z.enum(SERVICES)),
    })
    .superRefine(requireKeyForServices)
    .superRefine((values, context) => requireKindFields(hasStoredValue, values, context));
}

type FormValues = z.infer<ReturnType<typeof formSchema>>;

const EMPTY_FORM: FormValues = {
  name: "",
  kind: "password",
  group: "",
  source: "",
  username: "",
  url: "",
  notes: "",
  fields: [],
  key: "",
  value: "",
  allowedServices: [],
};

function toFormValues(secret: Secret): FormValues {
  return {
    name: secret.name,
    kind: secret.kind,
    group: secret.group ?? "",
    source: secret.source ?? "",
    username: secret.username ?? "",
    url: secret.url ?? "",
    notes: secret.notes ?? "",
    fields: secret.fields.map((field) => ({ ...field })),
    key: secret.key ?? "",
    value: "",
    allowedServices: SERVICES.filter((service) => secret.allowedServices.includes(service)),
  };
}

function toDraft({ value: _value, ...values }: FormValues): SecretDraft {
  const hasValue = kindHasValue(values.kind);
  return {
    ...values,
    // Ссылку сервисы не читают: значения у неё нет
    allowedServices: hasValue ? values.allowedServices : [],
    group: values.group || null,
    source: values.source || null,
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

/** Значение уходит на сервер только у видов, которые его хранят */
function valueOf(values: FormValues): string {
  return kindHasValue(values.kind) ? values.value : "";
}

interface SecretFormProps {
  readonly defaultValues: FormValues;
  /** У записи уже сохранено значение, поэтому пустое поле его не меняет */
  readonly hasStoredValue: boolean;
  readonly submitLabel: string;
  readonly onSubmit: (values: FormValues) => Promise<void>;
}

function SecretForm({ defaultValues, hasStoredValue, submitLabel, onSubmit }: SecretFormProps) {
  const {
    register,
    handleSubmit,
    setValue,
    getValues,
    control,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(formSchema(hasStoredValue)), defaultValues });
  const allowed = useWatch({ control, name: "allowedServices" });
  const kind = useWatch({ control, name: "kind" });
  const fieldRows = useFieldArray({ control, name: "fields" });
  const view = kindView(kind);
  const hasValue = kindHasValue(kind);
  const valueRequired = hasValue && !hasStoredValue;
  const presentNames = new Set(useWatch({ control, name: "fields" }).map((field) => field.name));
  const suggestions = view.fieldSuggestions.filter((name) => !presentNames.has(name));
  // Поле, которого нет у вида, остаётся видимым, пока в нём есть значение
  const showUsername = view.usernameLabel !== null || Boolean(defaultValues.username);
  const showUrl = view.urlLabel !== null || Boolean(defaultValues.url);
  const showKey = hasValue && (allowed.length > 0 || Boolean(defaultValues.key));

  /** Строка ssh заполняет пустые логин, хост и порт */
  const fillFromConnection = (index: number) => {
    const field = getValues(`fields.${index}`);
    const target = field.name === CONNECTION_FIELD ? parseSsh(field.value) : null;
    if (!target) {
      return;
    }
    if (target.user && !getValues("username")) {
      setValue("username", target.user);
    }
    const names = new Set(getValues("fields").map((item) => item.name));
    const extra = [
      { name: HOST_FIELD, value: target.host },
      ...(target.port ? [{ name: PORT_FIELD, value: target.port }] : []),
    ].filter((item) => !names.has(item.name));
    if (extra.length > 0) {
      fieldRows.append(extra, { shouldFocus: false });
    }
  };
  const groups = useSecretGroups().data ?? [];
  const groupListId = useId();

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
        <Field label="Название" required error={errors.name?.message}>
          {(control) => (
            <Input
              autoFocus
              placeholder="GitHub, Битрикс24, Telegram…"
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
        <Field label="Группа" error={errors.group?.message}>
          {(control) => (
            <>
              <Input
                list={groupListId}
                autoComplete="off"
                placeholder="Работа, Битрикс24, Дом…"
                {...control}
                {...register("group")}
              />
              <datalist id={groupListId}>
                {groups.map((item) => (
                  <option key={item.name} value={item.name} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        <Field label="Откуда">
          {(control) => (
            <Input
              autoComplete="off"
              placeholder="Кто выдал или где взято"
              {...control}
              {...register("source")}
            />
          )}
        </Field>
      </div>
      {showUsername || showUrl ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {showUsername ? (
            <Field label={view.usernameLabel ?? "Логин"}>
              {(control) => <Input autoComplete="off" {...control} {...register("username")} />}
            </Field>
          ) : null}
          {showUrl ? (
            <Field
              label={view.urlLabel ?? "Адрес"}
              required={!hasValue}
              error={errors.url?.message}
            >
              {(control) => <Input placeholder="https://" {...control} {...register("url")} />}
            </Field>
          ) : null}
        </div>
      ) : null}
      {hasValue ? (
        <Field
          label={view.valueLabel}
          required={valueRequired}
          error={errors.value?.message}
          hint={
            valueRequired ? view.valueHint : "Оставь пустым, чтобы не менять сохранённое значение"
          }
        >
          {(control) => (
            <div className="flex gap-1">
              <Textarea
                className="min-h-9 font-mono"
                rows={view.multiline ? 4 : 1}
                autoComplete="off"
                spellCheck={false}
                {...control}
                {...register("value")}
              />
              {view.generator ? (
                <IconButton
                  label="Сгенерировать пароль"
                  onClick={() => setValue("value", generatePassword(), { shouldValidate: true })}
                >
                  <Dices className="size-4" />
                </IconButton>
              ) : null}
            </div>
          )}
        </Field>
      ) : null}
      <FieldsEditor
        rows={fieldRows.fields}
        fieldProps={(index, part) => register(`fields.${index}.${part}`)}
        errors={errors.fields}
        suggestions={suggestions}
        onAdd={(name) => fieldRows.append({ name, value: "" }, { shouldFocus: true })}
        onRemove={fieldRows.remove}
        onValueBlur={fillFromConnection}
      />
      {hasValue ? (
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
      ) : null}
      {/* Ключ нужен, только когда запись читают сервисы */}
      {showKey ? (
        <Field
          label="Машинный ключ"
          required={allowed.length > 0}
          error={errors.key?.message}
          hint="По нему сервис получает значение, например bitrix.webhook_url"
        >
          {(control) => <Input className="font-mono" {...control} {...register("key")} />}
        </Field>
      ) : null}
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
