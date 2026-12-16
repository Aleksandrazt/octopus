import {
  ArrowUpRight,
  Crop,
  Droplets,
  Highlighter,
  Minus,
  MousePointer2,
  Pencil,
  RectangleHorizontal,
  Circle,
  Type,
  Hash,
  Grid3x3,
  type LucideIcon,
} from "lucide-react";

import type { ShapeKind } from "./shapes";

/** Инструменты редактора: выделение, обрезка и все виды пометок */
export type ToolId = "select" | "crop" | ShapeKind;

export interface Tool {
  readonly id: ToolId;
  readonly label: string;
  readonly icon: LucideIcon;
  /** Клавиша быстрого выбора */
  readonly key: string;
}

export const TOOLS: ReadonlyArray<Tool> = [
  { id: "select", label: "Выбрать и двигать", icon: MousePointer2, key: "v" },
  { id: "arrow", label: "Стрелка", icon: ArrowUpRight, key: "a" },
  { id: "rect", label: "Рамка", icon: RectangleHorizontal, key: "r" },
  { id: "ellipse", label: "Овал", icon: Circle, key: "o" },
  { id: "line", label: "Линия", icon: Minus, key: "l" },
  { id: "pen", label: "Карандаш", icon: Pencil, key: "p" },
  { id: "marker", label: "Маркер", icon: Highlighter, key: "m" },
  { id: "highlight", label: "Выделить цветом", icon: Droplets, key: "h" },
  { id: "text", label: "Подпись", icon: Type, key: "t" },
  { id: "step", label: "Номер шага", icon: Hash, key: "n" },
  { id: "blur", label: "Скрыть пикселями", icon: Grid3x3, key: "b" },
  { id: "crop", label: "Обрезать", icon: Crop, key: "c" },
];

export const TOOL_BY_KEY: ReadonlyMap<string, ToolId> = new Map(
  TOOLS.map((tool) => [tool.key, tool.id]),
);

export const COLORS = [
  { value: "#ef4444", label: "Красный" },
  { value: "#f97316", label: "Оранжевый" },
  { value: "#facc15", label: "Жёлтый" },
  { value: "#22c55e", label: "Зелёный" },
  { value: "#3b82f6", label: "Синий" },
  { value: "#a855f7", label: "Фиолетовый" },
  { value: "#ffffff", label: "Белый" },
  { value: "#111111", label: "Чёрный" },
] as const;

export const SIZES = [
  { id: "s", label: "Тонкая", factor: 2 },
  { id: "m", label: "Средняя", factor: 3.5 },
  { id: "l", label: "Толстая", factor: 6 },
] as const;

export type SizeId = (typeof SIZES)[number]["id"];

/**
 * Толщина линии в пикселях картинки. Снимок экрана 4K в два раза крупнее Full HD,
 * поэтому толщина растёт с размером, чтобы пометки выглядели одинаково
 */
export function strokeWidth(size: SizeId, imageLongSide: number): number {
  const factor = SIZES.find((option) => option.id === size)?.factor ?? SIZES[1].factor;
  return Math.round(factor * Math.max(1, imageLongSide / 1600) * 10) / 10;
}
