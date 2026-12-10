import type { Section } from "@/app/sections";
import { cn } from "@/lib/cn";

const SIZES = {
  sm: { box: "size-5 rounded", icon: "size-3" },
  lg: { box: "size-12 rounded-xl", icon: "size-6" },
} as const;

interface SectionIconProps {
  readonly section: Section;
  readonly size?: keyof typeof SIZES;
}

/** Цветная плитка со значком раздела */
export function SectionIcon({ section, size = "sm" }: SectionIconProps) {
  const { icon: Icon, tone, glow } = section;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center bg-linear-to-br text-white",
        tone,
        size === "lg" && `shadow-lg ${glow}`,
        SIZES[size].box,
      )}
    >
      <Icon className={SIZES[size].icon} strokeWidth={2.2} />
    </span>
  );
}
