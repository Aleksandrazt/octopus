import { REQUIRED } from "@/components/ui/Field";

import type { ItemDraft } from "./api";

/** Ограничения совпадают с CreatePlanItem в services/planner/schema/plan.py */
const TITLE_MAX = 200;
const NOTES_MAX = 5000;

export interface ItemValues {
  readonly title: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly notes: string;
}

export const EMPTY_VALUES: ItemValues = { title: "", startTime: "", endTime: "", notes: "" };

export type ItemErrors = Partial<Record<keyof ItemValues, string>>;

/** Ошибки формы дела: пустое название, конец без начала и конец не позже начала */
export function validateItem(values: ItemValues): ItemErrors {
  const errors: ItemErrors = {};
  const title = values.title.trim();
  if (!title) {
    errors.title = REQUIRED;
  } else if (title.length > TITLE_MAX) {
    errors.title = "Слишком длинное название";
  }
  if (values.endTime && !values.startTime) {
    errors.startTime = "Укажите время начала";
  } else if (values.endTime && values.endTime <= values.startTime) {
    errors.endTime = "Конец должен быть позже начала";
  }
  if (values.notes.length > NOTES_MAX) {
    errors.notes = "Слишком длинная заметка";
  }
  return errors;
}

/** Значения формы в поля дела для API: пустые строки становятся null */
export function toDraft(values: ItemValues): ItemDraft {
  return {
    title: values.title.trim(),
    notes: values.notes.trim() || null,
    startTime: values.startTime || null,
    endTime: values.endTime || null,
  };
}

export function fromDraft(draft: ItemDraft): ItemValues {
  return {
    title: draft.title,
    notes: draft.notes ?? "",
    startTime: draft.startTime ?? "",
    endTime: draft.endTime ?? "",
  };
}
