import type { TaskKind } from "./api";

export interface KindView {
  readonly noun: string;
  readonly placeholder: string;
  readonly doneLabel: string;
}

export const KIND_VIEWS: Record<TaskKind, KindView> = {
  plan: {
    noun: "пункт",
    placeholder: "Что сделать, например «перенос заметок между папками»",
    doneLabel: "Сделано",
  },
  bug: {
    noun: "баг",
    placeholder: "Что сломалось; скриншот — Ctrl+V",
    doneLabel: "Исправлено",
  },
};
