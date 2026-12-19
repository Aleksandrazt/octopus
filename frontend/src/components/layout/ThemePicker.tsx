import { Check, Palette } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useRef } from "react";

import { iconButtonClassName, POPOVER_CLASS, POPOVER_TRIGGER_CLASS } from "@/components/ui";
import { cn } from "@/lib/cn";
import { useTheme } from "@/theme";

const ITEM =
  "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted outline-none " +
  "select-none data-[highlighted]:bg-raised data-[highlighted]:text-ink data-[state=checked]:text-ink";

/** Кнопка-палитра внизу боковой панели рядом с кнопкой сервисов: меню тем из реестра */
export function ThemePicker() {
  const { theme, themes, setTheme } = useTheme();
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Как закрыли меню: мышью или касанием — рамку фокуса на кнопке не показываем,
  // с клавиатуры — показываем, чтобы было видно, где фокус
  const closedByPointer = useRef(false);

  /** Вернуть фокус на кнопку без рамки, если тему выбрали мышью */
  const returnFocus = (event: Event) => {
    if (closedByPointer.current) {
      event.preventDefault();
      triggerRef.current?.focus({ focusVisible: false });
    }
  };

  return (
    <DropdownMenu.Root
      onOpenChange={(open) => {
        if (open) {
          closedByPointer.current = false;
        }
      }}
    >
      <DropdownMenu.Trigger asChild>
        <button
          ref={triggerRef}
          type="button"
          aria-label="Сменить тему"
          title={`Тема: ${theme.name}`}
          className={cn(iconButtonClassName({ size: "md" }), POPOVER_TRIGGER_CLASS)}
        >
          <Palette aria-hidden className="size-4" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="top"
          align="start"
          sideOffset={8}
          className={cn(POPOVER_CLASS, "w-48")}
          onPointerDown={() => {
            closedByPointer.current = true;
          }}
          onKeyDown={() => {
            closedByPointer.current = false;
          }}
          onCloseAutoFocus={returnFocus}
        >
          <DropdownMenu.Label className="px-2 pt-1 pb-1.5 text-xs font-medium text-faint">
            Тема
          </DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={theme.id} onValueChange={setTheme}>
            {themes.map(({ id, name }) => (
              <DropdownMenu.RadioItem key={id} value={id} className={ITEM}>
                <span className="flex size-4 items-center justify-center">
                  <DropdownMenu.ItemIndicator>
                    <Check className="size-3.5 text-accent" />
                  </DropdownMenu.ItemIndicator>
                </span>
                {name}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
