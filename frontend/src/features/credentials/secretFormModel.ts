import { z } from "zod";

import { SERVICES } from "@/api/services";
import { REQUIRED } from "@/components/ui/Field";

import { kindHasValue, SECRET_KINDS, type Secret, type SecretDraft, type SecretKind } from "./api";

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

export function formSchema(hasStoredValue: boolean) {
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

export type FormValues = z.infer<ReturnType<typeof formSchema>>;

export const EMPTY_FORM: FormValues = {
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

export function toFormValues(secret: Secret): FormValues {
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

export function toDraft({ value: _value, ...values }: FormValues): SecretDraft {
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

export function generatePassword(): string {
  const bytes = crypto.getRandomValues(new Uint32Array(GENERATED_LENGTH));
  return Array.from(bytes, (byte) => GENERATED_ALPHABET[byte % GENERATED_ALPHABET.length]).join("");
}

/** Значение уходит на сервер только у видов, которые его хранят */
export function valueOf(values: FormValues): string {
  return kindHasValue(values.kind) ? values.value : "";
}
