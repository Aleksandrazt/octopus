import { describe, expect, it } from "vitest";

import type { BitrixTask, Project, TaskComment } from "./api";
import { buildClaudeBrief, type ClaudeBriefInput, hasBriefContent } from "./claudeBrief";

const task: BitrixTask = {
  id: 101,
  title: "Экспорт отчёта в Excel",
  description: "Нужен [b]экспорт[/b].\n[list][*]Колонки[*]Фильтры[/list]",
  status: 3,
  priority: 2,
  deadline: new Date(2026, 11, 20, 18, 0),
  createdAt: null,
  changedAt: null,
  groupId: 7,
  groupName: "Сайт",
  creator: null,
  responsible: null,
  tags: [],
};

const project: Project = {
  id: "0b8c3c2e-5a3a-4f7e-9d43-1c2b3a4d5e6f",
  name: "site-frontend",
  localPath: "F:\\Code\\site",
  description: null,
  repository: null,
  defaultBranch: "main",
  bitrixGroups: [],
  createdAt: new Date(2026, 0, 1),
  updatedAt: new Date(2026, 0, 1),
};

const comment = (fields: Partial<TaskComment>): TaskComment => ({
  id: 1,
  authorId: 1,
  authorName: "Иван Петров",
  createdAt: new Date(2026, 11, 10, 12, 5),
  text: "Добавь колонку [i]Сумма[/i]",
  files: [],
  ...fields,
});

const input = (fields: Partial<ClaudeBriefInput> = {}): ClaudeBriefInput => ({
  task,
  project,
  includeDescription: true,
  comments: [],
  instructions: "",
  ...fields,
});

describe("текст задачи для Claude", () => {
  it("собирает заголовок, сведения, репозиторий, описание, комментарии и указания", () => {
    const brief = buildClaudeBrief(
      input({
        comments: [comment({}), comment({ id: 2, authorName: "", createdAt: null, text: "Ок" })],
        instructions: "  Без миграций  ",
      }),
    );

    expect(brief).toBe(
      [
        "# Задача #101: Экспорт отчёта в Excel",
        "",
        "- Статус: Выполняется",
        "- Приоритет: Высокий",
        "- Срок: 20 дек. 2026, 18:00",
        "- Проект Битрикс24: Сайт",
        "",
        "## Репозиторий",
        "",
        "site-frontend — `F:\\Code\\site`",
        "",
        "## Описание",
        "",
        "Нужен **экспорт**.",
        "",
        "- Колонки",
        "- Фильтры",
        "",
        "## Комментарии",
        "",
        "### Иван Петров, 10 дек. 2026, 12:05",
        "",
        "Добавь колонку *Сумма*",
        "",
        "### Без имени",
        "",
        "Ок",
        "",
        "## Указания",
        "",
        "Без миграций",
        "",
      ].join("\n"),
    );
  });

  it("пропускает пустые сведения, репозиторий, невыбранное описание и пустые указания", () => {
    const bare = { ...task, status: null, priority: null, deadline: null, groupName: null };

    expect(buildClaudeBrief(input({ task: bare, project: null, includeDescription: false }))).toBe(
      "# Задача #101: Экспорт отчёта в Excel\n",
    );
  });

  it("называет файлы комментария, даже если текста в нём нет", () => {
    const files = [
      { id: 7, name: "макет.png", isImage: true },
      { id: 8, name: "смета.xlsx", isImage: false },
    ];
    const brief = buildClaudeBrief(
      input({ comments: [comment({ files }), comment({ id: 2, text: "", files })] }),
    );

    const names = "[Файл: макет.png]\n[Файл: смета.xlsx]";
    expect(brief).toContain(`Добавь колонку *Сумма*\n${names}\n`);
    expect(brief).toContain(`12:05\n\n${names}\n`);
  });

  it("убирает собачек из данных Битрикс24, но не из своих указаний", () => {
    const brief = buildClaudeBrief(
      input({
        task: {
          ...task,
          title: "@Сайт: отчёт",
          description: "[USER=5]Анна[/USER], почта anna@example.com[code]npm i @scope/pkg[/code]",
        },
        comments: [comment({ text: "[USER=1]Иван[/USER] глянь @src/report.ts" })],
        instructions: "Начни с @src/export.ts",
      }),
    );

    expect(brief).toContain("# Задача #101: Сайт: отчёт\n");
    expect(brief).toContain(
      "## Описание\n\nАнна, почта anna@example.com\n```\nnpm i @scope/pkg\n```\n",
    );
    expect(brief).toContain("12:05\n\nИван глянь src/report.ts\n");
    expect(brief).toContain("## Указания\n\nНачни с @src/export.ts\n");
  });

  it("подписывает неизвестный статус его номером", () => {
    expect(buildClaudeBrief(input({ task: { ...task, status: 42 } }))).toContain("- Статус: 42");
  });

  it("считает, что передавать нечего, без описания, комментариев и указаний", () => {
    expect(hasBriefContent(input())).toBe(true);
    expect(hasBriefContent(input({ includeDescription: false }))).toBe(false);
    expect(hasBriefContent(input({ task: { ...task, description: "  " } }))).toBe(false);
    expect(hasBriefContent(input({ includeDescription: false, comments: [comment({})] }))).toBe(
      true,
    );
    expect(hasBriefContent(input({ includeDescription: false, instructions: " " }))).toBe(false);
    expect(hasBriefContent(input({ includeDescription: false, instructions: "Да" }))).toBe(true);
  });
});
