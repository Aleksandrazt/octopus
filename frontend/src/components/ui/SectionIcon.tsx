import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/cn";

const SIZES = {
  sm: { box: "size-6 rounded-sm", icon: "size-3.5" },
  lg: { box: "size-11 rounded-lg", icon: "size-6" },
} as const;

/** Что значку и шапке нужно знать о разделе; реестр разделов подходит под этот вид */
export interface SectionLook {
  readonly title: string;
  readonly icon: LucideIcon;
  /** Градиент плитки значка */
  readonly tone: string;
  /** Свечение крупной плитки */
  readonly glow: string;
}

interface SectionIconProps {
  readonly section: SectionLook;
  readonly size?: keyof typeof SIZES;
}

/** Цветная плитка со значком раздела */
export function SectionIcon({ section, size = "sm" }: SectionIconProps) {
  const { icon: Icon, tone, glow } = section;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center bg-linear-to-br text-white inset-shadow-2xs inset-shadow-white/30",
        tone,
        size === "lg" && `shadow-lg ${glow}`,
        SIZES[size].box,
      )}
    >
      <Icon className={SIZES[size].icon} strokeWidth={2.2} />
    </span>
  );
}
