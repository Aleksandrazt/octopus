import { ImagePlus, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/cn";

import type { CaptureSurface } from "../screen";

/** Способ снимка на карточке выбора */
export interface CaptureMode {
  readonly id: string;
  readonly title: string;
  readonly hint: string;
  readonly icon: LucideIcon;
  readonly surface: CaptureSurface;
  /** После снимка выделить область на застывшем кадре */
  readonly selectRegion: boolean;
  /** Окно браузер снимает, даже если оно перекрыто, поэтому пауза не нужна */
  readonly needsDelay: boolean;
}

export function CaptureCard({
  mode,
  disabled,
  onClick,
}: {
  readonly mode: CaptureMode;
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  const Icon = mode.icon;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "group flex flex-col items-start gap-3 rounded-xl border border-line bg-panel p-4 text-left transition",
        "hover:-translate-y-0.5 hover:border-white/20 hover:bg-raised hover:shadow-xl hover:shadow-section-media-deep/10",
        "focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50",
      )}
    >
      <span className="inline-flex size-10 items-center justify-center rounded-lg bg-linear-to-br from-section-media to-section-media-deep text-canvas shadow-lg shadow-section-media-deep/20">
        <Icon className="size-5" />
      </span>
      <span>
        <span className="block font-medium">{mode.title}</span>
        <span className="mt-0.5 block text-xs text-muted">{mode.hint}</span>
      </span>
    </button>
  );
}
export function Countdown({ left }: { readonly left: number }) {
  return (
    <div
      role="status"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/70 backdrop-blur-sm"
    >
      <ImagePlus className="size-8 text-white/70" />
      <span className="text-7xl font-bold text-white tabular-nums">{left}</span>
      <span className="text-sm text-white/80">Переключись на окно, которое нужно снять</span>
    </div>
  );
}
