import { format } from "date-fns";
import { ru } from "date-fns/locale/ru";

import type { BitrixTask, Project, TaskComment } from "./api";
import { bbCodeToMarkdown } from "./bbcode";
import { cleanForClaude } from "./claudeText";
import { PRIORITY_LABELS, STATUS_LABELS } from "./options";

/** Что пользователь выбрал в карточке задачи для передачи в Claude */
export interface ClaudeBriefInput {
  readonly task: BitrixTask;
  /** Репозиторий необязателен: без него Claude получит только задачу */
  readonly project: Project | null;
  readonly includeDescription: boolean;
  readonly comments: ReadonlyArray<TaskComment>;
  readonly instructions: string;
}

const DATE_TIME = "d MMM yyyy, HH:mm";

const formatDate = (date: Date) => format(date, DATE_TIME, { locale: ru });

const label = (labels: Readonly<Record<number, string>>, value: number | null) =>
  value === null ? null : (labels[value] ?? String(value));

/** Сведения о задаче из Битрикс24, у которых есть значение */
function taskFacts(task: BitrixTask): string[] {
  const facts = [
    ["Статус", label(STATUS_LABELS, task.status)],
    ["Приоритет", label(PRIORITY_LABELS, task.priority)],
    ["Срок", task.deadline ? formatDate(task.deadline) : null],
    ["Проект Битрикс24", task.groupName],
  ] as const;
  return facts.flatMap(([name, value]) => (value ? [`- ${name}: ${value}`] : []));
}

const section = (title: string, body: string) => `## ${title}\n\n${body}`;

function commentBlock(comment: TaskComment): string {
  const author = comment.authorName || "Без имени";
  const heading = comment.createdAt ? `${author}, ${formatDate(comment.createdAt)}` : author;
  // Сами файлы в текст не вставить: Claude видит, что они были, по именам
  const files = comment.files.map((file) => `[Файл: ${file.name}]`);
  const body = [bbCodeToMarkdown(comment.text), ...files].filter(Boolean).join("\n");
  return cleanForClaude(`### ${heading}\n\n${body}`);
}

function hasDescription({ task, includeDescription }: ClaudeBriefInput): boolean {
  return includeDescription && Boolean(task.description.trim());
}

/** Есть что передать: описание, комментарии или свои указания */
export function hasBriefContent(input: ClaudeBriefInput): boolean {
  return hasDescription(input) || input.comments.length > 0 || Boolean(input.instructions.trim());
}

/**
 * Собирает один Markdown-текст задачи, который вставляется в чат с Claude. Данные Битрикс24
 * очищаются от служебных символов; репозиторий и свои указания остаются как есть, чтобы
 * в указаниях можно было намеренно сослаться на файл через @.
 */
export function buildClaudeBrief(input: ClaudeBriefInput): string {
  const { task, project, comments } = input;
  const facts = taskFacts(task);
  const instructions = input.instructions.trim();
  const parts = [
    cleanForClaude(
      [`# Задача #${task.id}: ${task.title}`, ...(facts.length ? ["", ...facts] : [])].join("\n"),
    ),
    project ? section("Репозиторий", `${project.name} — \`${project.localPath}\``) : null,
    hasDescription(input)
      ? section("Описание", cleanForClaude(bbCodeToMarkdown(task.description)))
      : null,
    comments.length ? section("Комментарии", comments.map(commentBlock).join("\n\n")) : null,
    instructions ? section("Указания", instructions) : null,
  ];
  return `${parts.filter((part) => part !== null).join("\n\n")}\n`;
}
