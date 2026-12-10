import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Склеивает классы Tailwind и убирает конфликтующие, чтобы пропс className переопределял базовые стили */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
