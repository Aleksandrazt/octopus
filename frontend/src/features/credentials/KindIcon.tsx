import { cn } from "@/lib/cn";

import type { SecretKind } from "./api";
import { KIND_VIEWS } from "./kinds";

const SIZES = {
  sm: { box: "size-8 rounded-lg", icon: "size-4" },
  lg: { box: "size-12 rounded-xl", icon: "size-6" },
} as const;

/** Плитка вида записи с подсветкой, как узел в редакторе n8n */
export function KindIcon({ kind, size = "sm" }: { kind: SecretKind; size?: keyof typeof SIZES }) {
  const { icon: Icon, tone } = KIND_VIEWS[kind];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center ring-1",
        tone,
        SIZES[size].box,
      )}
    >
      <Icon className={SIZES[size].icon} />
    </span>
  );
}
