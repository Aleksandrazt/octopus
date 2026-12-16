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
}

const DEFAULTS: TaskFilters = {
  preset: DEFAULT_STATUS_PRESET,
  role: DEFAULT_ROLE,
  sort: DEFAULT_SORT,
  folder: ALL_FOLDERS,
  search: "",
};

/** Имена параметров адреса для каждого фильтра */
const PARAMS = {
  preset: "status",
  role: "role",
  sort: "sort",
  folder: "folder",
  search: "q",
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
