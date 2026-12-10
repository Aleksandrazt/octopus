import { FileText, Key, KeyRound, type LucideIcon, Ticket, Fingerprint } from "lucide-react";

import type { SecretKind } from "./api";

interface KindView {
  readonly label: string;
  readonly icon: LucideIcon;
  /** Цвет плитки значка, как у узлов n8n */
  readonly tone: string;
}

export const KIND_VIEWS = {
  password: { label: "Пароль", icon: KeyRound, tone: "bg-sky-500/15 text-sky-300 ring-sky-400/30" },
  api_key: {
    label: "API-ключ",
    icon: Key,
    tone: "bg-amber-500/15 text-amber-300 ring-amber-400/30",
  },
  token: {
    label: "Токен",
    icon: Ticket,
    tone: "bg-violet-500/15 text-violet-300 ring-violet-400/30",
  },
  session: {
    label: "Сессия",
    icon: Fingerprint,
    tone: "bg-emerald-500/15 text-emerald-300 ring-emerald-400/30",
  },
  note: { label: "Заметка", icon: FileText, tone: "bg-rose-500/15 text-rose-300 ring-rose-400/30" },
} as const satisfies Record<SecretKind, KindView>;
