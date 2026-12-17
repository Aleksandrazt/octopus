import { useSearchParams } from "react-router";

import { TASK_ROLES, type TaskRole } from "./api";
import {
  DEFAULT_ROLE,
  DEFAULT_SORT,
  DEFAULT_STATUS_PRESET,
  STATUS_PRESET_IDS,
  type StatusPresetId,
  TASK_SORT_IDS,
  type TaskSort,
} from "./options";
import { ALL_FOLDERS } from "./tasks";

/** Фильтры списка задач: живут в адресе, чтобы переживать перезагрузку и ссылки */
export interface TaskFilters {
  readonly preset: StatusPresetId;
  readonly role: TaskRole;
  readonly sort: TaskSort;
  readonly folder: string;
  readonly search: string;
  /** "set" — только задачи со сроком (по умолчанию), "any" — все */
  readonly deadline: DeadlineFilter;
  /** Выбранные теги проекта через TAG_SEPARATOR; задача подходит, если есть любой из них */
  readonly tags: string;
}

export const DEADLINE_FILTERS = ["any", "set"] as const;
export type DeadlineFilter = (typeof DEADLINE_FILTERS)[number];
const TAG_SEPARATOR = ",";

/** Теги из фильтра списком */
export function selectedTags(filters: Pick<TaskFilters, "tags">): string[] {
  return filters.tags ? filters.tags.split(TAG_SEPARATOR) : [];
}

/** Тег добавляется в выбор или убирается из него */
export function toggleTag(filters: Pick<TaskFilters, "tags">, tag: string): string {
  const tags = selectedTags(filters);
  const next = tags.includes(tag) ? tags.filter((item) => item !== tag) : [...tags, tag];
  return next.join(TAG_SEPARATOR);
}

const DEFAULTS: TaskFilters = {
  preset: DEFAULT_STATUS_PRESET,
  role: DEFAULT_ROLE,
  sort: DEFAULT_SORT,
  folder: ALL_FOLDERS,
  search: "",
  // Задачи без срока обычно не горят, поэтому по умолчанию скрыты
  deadline: "set",
  tags: "",
};

/** Имена параметров адреса для каждого фильтра */
const PARAMS = {
  preset: "status",
  role: "role",
  sort: "sort",
  folder: "folder",
  search: "q",
  deadline: "deadline",
  tags: "tags",
} as const satisfies Record<keyof TaskFilters, string>;

function oneOf<T extends string>(values: ReadonlyArray<T>, value: string | null, fallback: T): T {
  return values.find((item) => item === value) ?? fallback;
}

/** Читает фильтры из адреса, подставляя значения по умолчанию для пустых и неизвестных */
export function readFilters(params: URLSearchParams): TaskFilters {
  return {
    preset: oneOf(STATUS_PRESET_IDS, params.get(PARAMS.preset), DEFAULTS.preset),
    role: oneOf(TASK_ROLES, params.get(PARAMS.role), DEFAULTS.role),
    sort: oneOf(TASK_SORT_IDS, params.get(PARAMS.sort), DEFAULTS.sort),
    folder: params.get(PARAMS.folder) || DEFAULTS.folder,
    search: params.get(PARAMS.search) ?? DEFAULTS.search,
    deadline: oneOf(DEADLINE_FILTERS, params.get(PARAMS.deadline), DEFAULTS.deadline),
    tags: params.get(PARAMS.tags) ?? DEFAULTS.tags,
  };
}

/** Фильтры задач и их замена; значения по умолчанию в адрес не пишутся */
export function useTaskFilters() {
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  const update = (changes: Partial<TaskFilters>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(changes) as [keyof TaskFilters, string][]) {
          if (value === DEFAULTS[key]) next.delete(PARAMS[key]);
          else next.set(PARAMS[key], value);
        }
        return next;
      },
      { replace: true },
    );
  return { filters, update, search: params.toString() };
}
