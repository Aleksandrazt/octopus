import {
  Braces,
  FileText,
  Fingerprint,
  Key,
  KeyRound,
  Link2,
  type LucideIcon,
  Server,
  Ticket,
  Webhook,
} from "lucide-react";

import type { SecretKind } from "./api";

/** Доп. поле сервера, которое разбирается на пользователя, хост и порт */
export const CONNECTION_FIELD = "Строка подключения";
export const HOST_FIELD = "Хост";
export const PORT_FIELD = "Порт";

export interface KindView {
  readonly label: string;
  readonly icon: LucideIcon;
  /** Цвет плитки значка, как у узлов n8n */
  readonly tone: string;
  /** Подпись зашифрованного значения в форме и карточке */
  readonly valueLabel: string;
  readonly valueHint?: string;
  /** Подпись логина; null скрывает поле, если оно не заполнено */
  readonly usernameLabel: string | null;
  /** Подпись адреса; null скрывает поле, если оно не заполнено */
  readonly urlLabel: string | null;
  /** Названия доп. полей, которые форма предлагает добавить одним нажатием */
  readonly fieldSuggestions: ReadonlyArray<string>;
  /** Доп. поле, которое копируется кнопкой прямо из списка */
  readonly quickField?: string;
  readonly multiline?: boolean;
  /** Показывать кнопку генерации пароля */
  readonly generator?: boolean;
}

export const KIND_VIEWS = {
  password: {
    label: "Логин и пароль",
    icon: KeyRound,
    tone: "bg-sky-500/15 text-[light-dark(var(--color-sky-700),var(--color-sky-300))] ring-sky-400/30",
    valueLabel: "Пароль",
    usernameLabel: "Логин",
    urlLabel: "Адрес сайта",
    fieldSuggestions: ["Почта для восстановления", "Телефон"],
    generator: true,
  },
  api_key: {
    label: "API-ключ",
    icon: Key,
    tone: "bg-amber-500/15 text-[light-dark(var(--color-amber-700),var(--color-amber-300))] ring-amber-400/30",
    valueLabel: "Ключ",
    usernameLabel: null,
    urlLabel: "Адрес API",
    fieldSuggestions: ["Модель", "Профиль API", "Лимит запросов", "Организация"],
  },
  token: {
    label: "Токен",
    icon: Ticket,
    tone: "bg-violet-500/15 text-[light-dark(var(--color-violet-700),var(--color-violet-300))] ring-violet-400/30",
    valueLabel: "Токен",
    usernameLabel: null,
    urlLabel: "Адрес",
    fieldSuggestions: ["Срок действия", "Права"],
  },
  webhook: {
    label: "Вебхук",
    icon: Webhook,
    tone: "bg-orange-500/15 text-[light-dark(var(--color-orange-700),var(--color-orange-300))] ring-orange-400/30",
    valueLabel: "Адрес вебхука",
    valueHint: "В адресе обычно есть токен, поэтому он хранится зашифрованным",
    usernameLabel: null,
    urlLabel: null,
    fieldSuggestions: ["Метод", "Событие", "Формат"],
  },
  server: {
    label: "Сервер",
    icon: Server,
    tone: "bg-teal-500/15 text-[light-dark(var(--color-teal-700),var(--color-teal-300))] ring-teal-400/30",
    valueLabel: "Пароль администратора",
    usernameLabel: "Пользователь",
    urlLabel: null,
    fieldSuggestions: [CONNECTION_FIELD, HOST_FIELD, PORT_FIELD, "Панель управления"],
    quickField: CONNECTION_FIELD,
    generator: true,
  },
  session: {
    label: "Сессия",
    icon: Fingerprint,
    tone: "bg-emerald-500/15 text-[light-dark(var(--color-emerald-700),var(--color-emerald-300))] ring-emerald-400/30",
    valueLabel: "Строка сессии",
    usernameLabel: null,
    urlLabel: null,
    fieldSuggestions: [],
    multiline: true,
  },
  note: {
    label: "Заметка",
    icon: FileText,
    tone: "bg-rose-500/15 text-[light-dark(var(--color-rose-700),var(--color-rose-300))] ring-rose-400/30",
    valueLabel: "Текст",
    usernameLabel: null,
    urlLabel: null,
    fieldSuggestions: [],
    multiline: true,
  },
  custom: {
    label: "Произвольная",
    icon: Braces,
    tone: "bg-slate-500/15 text-[light-dark(var(--color-slate-700),var(--color-slate-300))] ring-slate-400/30",
    valueLabel: "Значение",
    usernameLabel: "Логин",
    urlLabel: "Адрес",
    fieldSuggestions: [],
  },
  link: {
    label: "Ссылка",
    icon: Link2,
    tone: "bg-cyan-500/15 text-[light-dark(var(--color-cyan-700),var(--color-cyan-300))] ring-cyan-400/30",
    valueLabel: "Адрес",
    usernameLabel: null,
    urlLabel: "Адрес",
    fieldSuggestions: [],
  },
} as const satisfies Record<SecretKind, KindView>;

/** Профиль вида с общим типом, чтобы обращаться к необязательным свойствам */
export function kindView(kind: SecretKind): KindView {
  return KIND_VIEWS[kind];
}
