import { zodResolver } from "@hookform/resolvers/zod";
import { Dices } from "lucide-react";
import { useId } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";

import { SERVICES, type ServiceName } from "@/api/services";
import { Button, IconButton } from "@/components/ui/Button";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { cn } from "@/lib/cn";

import { kindHasValue, SECRET_KINDS } from "./api";
import { FieldsEditor } from "./FieldsEditor";
import { useSecretGroups } from "./hooks";
import { CONNECTION_FIELD, HOST_FIELD, KIND_VIEWS, kindView, PORT_FIELD } from "./kinds";
import { parseSsh } from "./ssh";
import { type FormValues, formSchema, generatePassword } from "./secretFormModel";

interface SecretFormProps {
  readonly defaultValues: FormValues;
  /** У записи уже сохранено значение, поэтому пустое поле его не меняет */
  readonly hasStoredValue: boolean;
  readonly submitLabel: string;
  readonly onSubmit: (values: FormValues) => Promise<void>;
}

/** Поля записи: вид, доступ сервисов, значение и дополнительные поля */
export function SecretForm({
  defaultValues,
  hasStoredValue,
  submitLabel,
  onSubmit,
}: SecretFormProps) {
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
