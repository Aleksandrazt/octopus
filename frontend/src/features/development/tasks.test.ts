import { describe, expect, it } from "vitest";

import type { BitrixTask, Project } from "./api";
import { readFilters, selectedTags, toggleTag } from "./filters";
import {
  ALL_FOLDERS,
  deadlineState,
  filterTasks,
  folderKey,
  folderTags,
  formatDeadline,
  linkedProjects,
  NO_GROUP_FOLDER,
  sortTasks,
} from "./tasks";

const NOW = new Date(2026, 11, 16, 12, 0);

function task(fields: Partial<BitrixTask> & Pick<BitrixTask, "id">): BitrixTask {
  return {
    title: `Задача ${fields.id}`,
    description: "",
    status: 3,
    priority: 1,
    deadline: null,
    createdAt: null,
    changedAt: null,
    groupId: null,
    groupName: null,
    creator: null,
    responsible: null,
    tags: [],
    ...fields,
  };
}

const at = (day: number, hour = 12) => new Date(2026, 11, day, hour);

describe("сортировка задач", () => {
  const tasks = [
    task({ id: 1, priority: 1, deadline: at(20) }),
    task({ id: 2, priority: 2, deadline: null, changedAt: at(15) }),
    task({ id: 3, priority: 2, deadline: at(18), changedAt: at(16) }),
    task({ id: 4, priority: null, deadline: at(17) }),
    task({ id: 5, priority: 1, deadline: at(20) }),
  ];

  it("по важности: высокий приоритет, затем ближний срок, затем номер", () => {
    expect(sortTasks(tasks, "priority").map((t) => t.id)).toEqual([3, 2, 1, 5, 4]);
  });

  it("по сроку: задачи без срока в конце", () => {
    expect(sortTasks(tasks, "deadline").map((t) => t.id)).toEqual([4, 3, 1, 5, 2]);
  });

  it("недавно изменённые сверху", () => {
    expect(sortTasks(tasks, "changed").map((t) => t.id)).toEqual([3, 2, 1, 4, 5]);
  });

  it("своя очередь важнее сортировки: сейчас, дальше, остальные, на паузе", () => {
    const marks = new Map([
      [3, "paused"],
      [4, "now"],
      [5, "next"],
    ] as const);
    expect(sortTasks(tasks, "priority", marks).map((t) => t.id)).toEqual([4, 5, 2, 1, 3]);
  });
});

describe("фильтр задач", () => {
  const tasks = [
    task({ id: 10, title: "Экспорт отчёта", groupId: 7 }),
    task({ id: 11, title: "Логи", groupId: null }),
    task({ id: 212, title: "Форма", groupId: 7 }),
  ];

  it("оставляет задачи папки и ищет по номеру и названию без учёта регистра", () => {
    expect(filterTasks(tasks, ALL_FOLDERS, "").map((t) => t.id)).toEqual([10, 11, 212]);
    expect(filterTasks(tasks, "7", "").map((t) => t.id)).toEqual([10, 212]);
    expect(filterTasks(tasks, NO_GROUP_FOLDER, "").map((t) => t.id)).toEqual([11]);
    expect(filterTasks(tasks, ALL_FOLDERS, " ЭКСПОРТ ").map((t) => t.id)).toEqual([10]);
    expect(filterTasks(tasks, ALL_FOLDERS, "21").map((t) => t.id)).toEqual([212]);
  });

  it("строит ключ папки из номера проекта", () => {
    expect(folderKey(7)).toBe("7");
    expect(folderKey(null)).toBe(NO_GROUP_FOLDER);
  });
});

describe("срок задачи", () => {
  it("определяет близость срока", () => {
    expect(deadlineState(null, NOW)).toBe("none");
    expect(deadlineState(at(16, 9), NOW)).toBe("overdue");
    expect(deadlineState(at(16, 18), NOW)).toBe("today");
    expect(deadlineState(at(19), NOW)).toBe("soon");
    expect(deadlineState(at(25), NOW)).toBe("later");
  });

  it("пишет срок коротко", () => {
    expect(formatDeadline(at(16, 18), NOW)).toBe("сегодня 18:00");
    expect(formatDeadline(at(17, 10), NOW)).toBe("завтра 10:00");
    expect(formatDeadline(at(15, 9), NOW)).toBe("вчера 09:00");
    expect(formatDeadline(at(25), NOW)).toBe("25 дек.");
    expect(formatDeadline(new Date(2027, 0, 5), NOW)).toBe("5 янв. 2027");
  });
});

describe("связанные репозитории", () => {
  const project = (name: string, groups: number[]): Project => ({
    id: name,
    name,
    localPath: "/w",
    description: null,
    repository: null,
    defaultBranch: "main",
    bitrixGroups: groups.map((id) => ({ id, name: `П${id}` })),
    createdAt: NOW,
    updatedAt: NOW,
  });

  it("находит репозитории проекта Битрикс24 и ничего не даёт задаче без проекта", () => {
    const projects = [project("a", [7, 9]), project("b", [9]), project("c", [])];
    expect(linkedProjects(projects, 9).map((p) => p.name)).toEqual(["a", "b"]);
    expect(linkedProjects(projects, 7).map((p) => p.name)).toEqual(["a"]);
    expect(linkedProjects(projects, null)).toEqual([]);
  });
});

describe("фильтры в адресе", () => {
  it("подставляет значения по умолчанию для пустых и неизвестных параметров", () => {
    expect(readFilters(new URLSearchParams("status=bogus&role=boss"))).toEqual({
      preset: "progress",
      role: "responsible",
      sort: "priority",
      folder: ALL_FOLDERS,
      search: "",
      deadline: "set",
      tags: "",
    });
    expect(
      readFilters(
        new URLSearchParams(
          "status=all&role=auditor&sort=deadline&folder=7&q=лог&deadline=any&tags=P1,ui",
        ),
      ),
    ).toEqual({
      preset: "all",
      role: "auditor",
      sort: "deadline",
      folder: "7",
      search: "лог",
      deadline: "any",
      tags: "P1,ui",
    });
    expect(readFilters(new URLSearchParams("deadline=maybe")).deadline).toBe("set");
  });
});

describe("теги", () => {
  const tagged = [
    task({ id: 1, groupId: 7, tags: ["ui", "P1"] }),
    task({ id: 2, groupId: 7, tags: ["ui"] }),
    task({ id: 3, groupId: 7 }),
    task({ id: 4, groupId: 9, tags: ["api"] }),
  ];

  it("собирает теги папки с числом задач, частые первыми", () => {
    expect(folderTags(tagged, "7")).toEqual([
      { name: "ui", count: 2 },
      { name: "P1", count: 1 },
    ]);
    expect(folderTags(tagged, "9")).toEqual([{ name: "api", count: 1 }]);
  });

  it("оставляет задачи с любым из выбранных тегов", () => {
    expect(filterTasks(tagged, "7", "", ["P1"]).map((item) => item.id)).toEqual([1]);
    expect(filterTasks(tagged, "7", "", ["P1", "ui"]).map((item) => item.id)).toEqual([1, 2]);
    expect(filterTasks(tagged, "7", "", []).map((item) => item.id)).toEqual([1, 2, 3]);
  });

  it("переключает тег в выборе", () => {
    expect(toggleTag({ tags: "" }, "ui")).toBe("ui");
    expect(toggleTag({ tags: "ui" }, "P1")).toBe("ui,P1");
    expect(toggleTag({ tags: "ui,P1" }, "ui")).toBe("P1");
    expect(selectedTags({ tags: "" })).toEqual([]);
  });
});
