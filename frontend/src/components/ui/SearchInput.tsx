import { Search, X } from "lucide-react";
import type { ComponentProps } from "react";

import { cn } from "@/lib/cn";

import { IconButton } from "./Button";

interface SearchInputProps extends Omit<ComponentProps<"input">, "value" | "onChange" | "type"> {
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  /**
   * Имя поля для экранного диктора. Обязательно: без него поле взяло бы имя из подписи
   * вокруг, куда входит и кнопка «Очистить поиск»
   */
  readonly "aria-label": string;
  /** Крестик, который очищает поиск, пока в поле есть текст */
  readonly clearable?: boolean;
}

/**
 * Поле поиска со значком лупы. className задаёт место поля в раскладке, например
 * ширину в панели фильтров, а остальные пропсы уходят в само поле
 */
export function SearchInput({
  value,
  onValueChange,
  clearable = false,
  className,
  ...props
}: SearchInputProps) {
  return (
    <label
      className={cn(
        "flex h-9 cursor-text items-center gap-2 rounded-lg border border-transparent bg-raised/50 px-3 transition-colors",
        "hover:bg-raised/70 focus-within:border-accent focus-within:bg-canvas focus-within:ring-2 focus-within:ring-accent/30",
        className,
      )}
    >
      <Search aria-hidden className="size-4 shrink-0 text-faint" />
      <input
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        className="w-full bg-transparent text-sm outline-none placeholder:text-faint"
        {...props}
      />
      {clearable && value ? (
        <IconButton
          label="Очистить поиск"
          size="sm"
          className="-mr-1.5"
          onClick={() => onValueChange("")}
        >
          <X className="size-3.5" />
        </IconButton>
      ) : null}
    </label>
  );
}
