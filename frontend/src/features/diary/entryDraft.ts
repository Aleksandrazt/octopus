import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { diaryApi, type Entry, type EntryDraft, type RequiredMedia, type Template } from "./api";
import { diaryKeys } from "./hooks";
import type { MediaKind } from "./media";
import {
  inputsFromValues,
  presetInputs,
  titleMode,
  valuesFromInputs,
  type FieldInputs,
} from "./templates";

/*
 * Состояние формы записи дневника: поля, черновик для API, обязательные вложения
 * и план типа записи. Отображение — в EntryCard и EntryForm
 */

/** Значение списка «Тип записи» для произвольной записи без шаблона */
export const PLAIN = "";

const MEDIA_NOUNS: Readonly<Record<RequiredMedia, string>> = { photo: "фото", video: "видео" };

/** Чего не хватает записи по шаблону: обязательное фото или видео, если его нет среди файлов */
export function missingMedia(
  template: Template | undefined,
  kinds: ReadonlyArray<MediaKind>,
): RequiredMedia | null {
  const required = template?.requiredMedia ?? null;
  return required && !kinds.includes(required) ? required : null;
}

export function requirementText(template: Template, media: RequiredMedia): string {
  return `Для записи «${template.name}» нужно ${MEDIA_NOUNS[media]}`;
}

/**
 * Почему файл нельзя удалить: он последний обязательного вида. Без запрета запись
 * «Танцы» могла бы остаться без видео, ведь сервер это правило не проверяет
 */
export function lockedReason(
  template: Template | undefined,
  photos: ReadonlyArray<Entry["photos"][number]>,
  photo: Entry["photos"][number],
): string | undefined {
  const required = template?.requiredMedia;
  if (!template || photo.kind !== required) {
    return undefined;
  }
  const sameKind = photos.filter(({ kind }) => kind === required).length;
  return sameKind === 1
    ? `${requirementText(template, required)}: сначала добавь другое ${MEDIA_NOUNS[required]}`
    : undefined;
}

/**
 * Обложка записи — первое фото, видео ею не становится: так её выбирают воспоминания
 * и календарь. undefined — выбирать не из чего, true — это фото и есть обложка
 */
export function coverChoice(
  photos: ReadonlyArray<Entry["photos"][number]>,
  photo: Entry["photos"][number],
): boolean | undefined {
  const pictures = photos.filter(({ kind }) => kind === "photo");
  if (photo.kind !== "photo" || pictures.length < 2) {
    return undefined;
  }
  return pictures[0] === photo;
}

export interface EntryFields {
  readonly title: string;
  readonly text: string;
  readonly templateId: string;
  readonly inputs: FieldInputs;
}

/** Состояние полей формы записи, их изменение и проверка перед сохранением */
export function useEntryFields(initial: EntryFields) {
  const [fields, setFields] = useState(initial);
  // Ошибки значений подсвечиваются у полей после первой попытки сохранить
  const [checked, setChecked] = useState(false);
  const change = (changes: Partial<EntryFields>) =>
    setFields((current) => ({ ...current, ...changes }));
  /** Подсветить поля с ошибкой и перечислить их; true — черновик можно сохранять */
  const check = (invalid: ReadonlyArray<string>): boolean => {
    setChecked(true);
    if (invalid.length) {
      toast.error(`Проверь значения: ${invalid.join(", ")}`);
    }
    return !invalid.length;
  };
  return { fields, change, update: setFields, checked, check };
}

export type EntryFieldsState = ReturnType<typeof useEntryFields>;

export function fieldsOf(entry: Entry, templates: ReadonlyArray<Template>): EntryFields {
  const template = templates.find(({ id }) => id === entry.templateId);
  return {
    title: entry.title ?? "",
    text: entry.text ?? "",
    templateId: entry.templateId ?? PLAIN,
    inputs: template ? inputsFromValues(template.fields, entry.values) : {},
  };
}

interface BuiltDraft {
  readonly draft: EntryDraft;
  /** Подписи полей, где набрано не число, число вне границ или неизвестный вариант */
  readonly invalid: string[];
}

/** Черновик для API: пустая строка — нет заголовка или текста, значения — по полям шаблона */
export function buildDraft(fields: EntryFields, templates: ReadonlyArray<Template>): BuiltDraft {
  const template = templates.find(({ id }) => id === fields.templateId);
  const { values, invalid } = template
    ? valuesFromInputs(template.fields, fields.inputs)
    : { values: {}, invalid: [] };
  return {
    draft: {
      // Заголовок по шаблону типа собирает Diary, а цитате он не нужен
      title: titleMode(template) === "manual" ? fields.title.trim() || null : null,
      text: fields.text.trim() ? fields.text : null,
      templateId: template?.id ?? null,
      values,
    },
    invalid,
  };
}

export function hasContent({ title, text, values }: EntryDraft): boolean {
  return Boolean(title ?? text) || Object.keys(values).length > 0;
}

/** Есть ли у шаблона план, который подставляется в новую запись */
export function hasPreset(template: Template | undefined): boolean {
  return Boolean(template?.fields.some(({ preset }) => preset?.length));
}

/** Последняя запись шаблона до дня новой записи: из неё переносятся рабочие веса */
export function previousEntry(entries: ReadonlyArray<Entry>, date: string): Entry | undefined {
  return entries.filter((entry) => entry.date <= date).at(-1);
}

/** Подставить план типа записи, когда его выбрали в форме: прошлые записи догружаются */
export function usePrefill(date: string) {
  const queryClient = useQueryClient();
  return async (template: Template | undefined): Promise<FieldInputs> => {
    if (!template || !hasPreset(template)) {
      return {};
    }
    try {
      const entries = await queryClient.fetchQuery({
        queryKey: diaryKeys.templateEntries(template.id),
        queryFn: ({ signal }) => diaryApi.templateEntries(template.id, signal),
      });
      return presetInputs(template, previousEntry(entries, date));
    } catch {
      // Без прошлых записей план всё равно подставляется, только без весов
      return presetInputs(template, undefined);
    }
  };
}
