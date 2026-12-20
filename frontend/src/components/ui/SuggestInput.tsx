import { useId, useState, type ComponentProps, type KeyboardEvent } from "react";

import { cn } from "@/lib/cn";
import { fold, matchSuggestions, needleOf } from "@/lib/suggestions";

import { Input } from "./Field";

/** Вариант с выделенным совпадением */
function Highlighted({ text, query }: { readonly text: string; readonly query: string }) {
  const needle = needleOf(query);
  const at = needle ? fold(text).indexOf(needle) : -1;
  if (at < 0) {
    return <>{text}</>;
  }
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-sm bg-accent/25 text-ink">{text.slice(at, at + needle.length)}</mark>
      {text.slice(at + needle.length)}
    </>
  );
}

interface SuggestInputProps extends Omit<ComponentProps<"input">, "value" | "onChange"> {
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Варианты в порядке важности, например частые первыми */
  readonly suggestions: ReadonlyArray<string>;
}

/**
 * Поле ввода с подсказками из уже известных значений. Стрелки выбирают вариант,
 * Enter подставляет его, Esc закрывает список; свободный ввод тоже допустим
 */
export function SuggestInput({
  value,
  onChange,
  suggestions,
  onBlur,
  onFocus,
  onKeyDown,
  ...props
}: SuggestInputProps) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const matches = open ? matchSuggestions(value, suggestions) : [];
  const expanded = matches.length > 0;
  const optionId = (index: number) => `${listId}-${index}`;

  const choose = (option: string) => {
    onChange(option);
    setOpen(false);
    setActive(-1);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Окно вокруг могло отменить Esc ещё до поля, чтобы уступить списку:
    // своё действие пропускаем, только если его отменил вызывающий код
    const preventedBefore = event.defaultPrevented;
    onKeyDown?.(event);
    if (event.defaultPrevented && !preventedBefore) {
      return;
    }
    const step = KEY_STEPS[event.key];
    if (step !== undefined) {
      event.preventDefault();
      setOpen(true);
      setActive((current) =>
        matches.length ? (current + step + matches.length) % matches.length : -1,
      );
      return;
    }
    const picked = matches[active];
    if (event.key === "Enter" && expanded && picked !== undefined) {
      // Enter выбирает подсказку, а не отправляет форму
      event.preventDefault();
      choose(picked);
    } else if (event.key === "Escape" && expanded) {
      // Esc закрывает только список; окно уступает ему сам, см. Dialog
      event.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div className="relative">
      <Input
        {...props}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={expanded && active >= 0 ? optionId(active) : undefined}
        autoComplete="off"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={(event) => {
          onFocus?.(event);
          setOpen(true);
        }}
        onBlur={(event) => {
          onBlur?.(event);
          setOpen(false);
          setActive(-1);
        }}
        onKeyDown={handleKeyDown}
      />
      {expanded ? (
        <ul
          id={listId}
          role="listbox"
          className="absolute top-full right-0 left-0 z-30 mt-1 max-h-64 overflow-y-auto rounded-md border border-line bg-raised py-1 shadow-lg"
        >
          {matches.map((option, index) => (
            <li
              key={option}
              id={optionId(index)}
              role="option"
              aria-selected={index === active}
              // mousedown, а не click: иначе поле потеряет фокус и список закроется раньше
              onMouseDown={(event) => {
                event.preventDefault();
                choose(option);
              }}
              onMouseEnter={() => setActive(index)}
              className={cn(
                "cursor-pointer truncate px-3 py-1.5 text-sm",
                index === active ? "bg-accent/15 text-ink" : "text-muted",
              )}
            >
              <Highlighted text={option} query={value} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Стрелки двигают выбор по списку по кругу */
const KEY_STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };
