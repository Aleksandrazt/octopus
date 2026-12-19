import type { Column, Entry, Template, TemplateField } from "./api";

/** Колонка списка для тестов: без единицы и вариантов, если их не задали */
export function column(fields: Pick<Column, "id" | "label" | "kind"> & Partial<Column>): Column {
  return { unit: null, options: null, ...fields };
}

/** Поле шаблона для тестов: простое, если не задали колонки, группировку и план */
export function field(
  fields: Pick<TemplateField, "id" | "label" | "kind"> & Partial<TemplateField>,
): TemplateField {
  return { unit: null, options: null, columns: null, groupBy: null, preset: null, ...fields };
}

/** Шаблон для тестов с идентификатором «t» */
export function template(
  fields: TemplateField[],
  display: Template["display"] = "default",
): Template {
  return {
    id: "t",
    name: "Шаблон",
    fields,
    showInMemories: false,
    countsAsActivity: true,
    requiredMedia: null,
    display,
    titlePattern: null,
    followUpTemplateId: null,
  };
}

/** Запись шаблона «t» за дату */
export function entry(date: string, values: Entry["values"], text: string | null = null): Entry {
  const now = new Date();
  return {
    id: date,
    date,
    title: null,
    text,
    templateId: "t",
    values,
    photos: [],
    createdAt: now,
    updatedAt: now,
  };
}
