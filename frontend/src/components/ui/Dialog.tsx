import { X } from "lucide-react";
import { AlertDialog, Dialog as RadixDialog } from "radix-ui";
import { useRef, type ReactNode } from "react";

import { cn } from "@/lib/cn";

import { Button, IconButton } from "./Button";
import type { ButtonVariant } from "./styles";

const OVERLAY =
  "fixed inset-0 z-40 bg-black/60 backdrop-blur-sm " +
  "data-[state=closed]:animate-overlay-out data-[state=open]:animate-overlay-in";
const CONTENT =
  "fixed top-1/2 left-1/2 z-50 max-h-[90dvh] -translate-x-1/2 -translate-y-1/2 " +
  "rounded-2xl border border-line bg-panel shadow-2xl shadow-black/60 " +
  "data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in";

/** На телефоне окно выезжает снизу во всю ширину, как лист в iOS: до кнопок достаёт палец */
const SHEET =
  "max-sm:inset-x-0 max-sm:top-auto max-sm:bottom-0 max-sm:w-full max-sm:translate-0 " +
  "max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0 max-sm:pb-[env(safe-area-inset-bottom)] " +
  "max-sm:data-[state=closed]:animate-sheet-out max-sm:data-[state=open]:animate-sheet-in";

/**
 * Размеры окна: обычная форма, окно с вкладками и почти весь экран для проигрывателя
 * и чтения. У окна с вкладками высота постоянная: оно не прыгает при переключении
 */
const SIZES = {
  form: "w-[min(560px,92vw)]",
  tabs: "h-[min(760px,90vh)] w-[min(800px,92vw)]",
  wide: "w-[min(1200px,96vw)]",
} as const;

interface DialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description?: string;
  /**
   * Ссылки справа от описания. Они в одну строку и прокручиваются вбок, поэтому, загрузившись
   * позже окна, не сдвигают его содержимое
   */
  readonly links?: ReactNode;
  /** Закрывать кликом мимо окна: только для просмотра, где нечего потерять */
  readonly closeOnOutsideClick?: boolean;
  /** Сведения рядом с крестиком, например состояние автосохранения */
  readonly status?: ReactNode;
  readonly size?: keyof typeof SIZES;
  readonly children: ReactNode;
}

/** Запретить закрытие кликом мимо: в окне может быть почти заполненная форма */
function keepOpen(event: Event) {
  event.preventDefault();
}

/**
 * Поле с раскрытым списком подсказок. Только оно: кнопка «Обзор…» и другие
 * раскрывашки тоже помечены aria-expanded, но Esc сами не обрабатывают
 */
const EXPANDED_COMBOBOX = '[role="combobox"][aria-expanded="true"]';

/** Поле с атрибутом data-handles-escape само отменяет правку по Esc */
const ESCAPE_OWNERS = `${EXPANDED_COMBOBOX}, [data-handles-escape]`;

/**
 * Esc в раскрытом списке подсказок закрывает только список, а в правке на месте отменяет
 * только правку. Radix ловит Esc на документе раньше самого поля, поэтому окно уступает
 * ему здесь, а остальное делает поле
 */
function yieldEscapeToField(event: KeyboardEvent) {
  if (event.target instanceof Element && event.target.matches(ESCAPE_OWNERS)) {
    event.preventDefault();
  }
}

/**
 * Модальное окно на Radix: фокус, Esc и блокировку прокрутки берёт на себя библиотека.
 * По умолчанию клик мимо окна его не закрывает, закрывают крестик, «Отмена» и Esc.
 * Прокручивается только содержимое: заголовок и крестик длинного окна всегда на виду
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  links,
  closeOnOutsideClick = false,
  status,
  size = "form",
  children,
}: DialogProps) {
  const body = useRef<HTMLDivElement>(null);
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className={OVERLAY} />
        <RadixDialog.Content
          className={cn(CONTENT, "flex flex-col", SIZES[size], SHEET)}
          onInteractOutside={closeOnOutsideClick ? undefined : keepOpen}
          onEscapeKeyDown={yieldEscapeToField}
          // Без autoFocus в форме фокус получает содержимое, а не крестик: так окно
          // сразу прокручивается стрелками и PageDown
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            body.current?.focus();
          }}
          // Без описания окну не на что ссылаться: пустая ссылка путает экранного диктора
          {...(description ? {} : { "aria-describedby": undefined })}
        >
          <div className="flex shrink-0 items-start justify-between gap-4 px-4 pt-5 pb-3 sm:px-6 sm:pt-6 sm:pb-4">
            <div className="min-w-0 break-words">
              <RadixDialog.Title className="text-lg font-semibold">{title}</RadixDialog.Title>
              {description ? (
                <div className="mt-1 flex items-center gap-4">
                  <RadixDialog.Description className="text-sm text-muted">
                    {description}
                  </RadixDialog.Description>
                  {links ? (
                    <div className="min-w-0 flex-1 [scrollbar-width:none] overflow-x-auto overflow-y-hidden">
                      {links}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {status}
              <RadixDialog.Close asChild>
                <IconButton label="Закрыть" className="rounded-full bg-raised/60">
                  <X className="size-4" />
                </IconButton>
              </RadixDialog.Close>
            </div>
          </div>
          {/* Верхний отступ оставляет место рамке фокуса первого поля */}
          <div
            ref={body}
            tabIndex={-1}
            className={cn(
              "min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-6 outline-none sm:px-6",
              // Место под полосу прокрутки занято всегда: вкладки не сдвигаются вбок
              size === "tabs" && "[scrollbar-gutter:stable]",
            )}
          >
            {children}
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

interface ConfirmProps {
  readonly trigger: ReactNode;
  /** Вопрос окна, например «Удалить запись?»; он же доступное имя окна */
  readonly title: string;
  /** Название записи, над которой действие: показывается в кавычках первой строкой */
  readonly subject?: string;
  /** Что произойдёт, например «Удалится без возможности восстановления.» */
  readonly description?: string;
  readonly confirmLabel: string;
  /** Вид кнопки подтверждения: обратимым действиям не нужна красная */
  readonly confirmVariant?: ButtonVariant;
  readonly onConfirm: () => void;
}

/**
 * Подтверждение необратимого действия — единый паттерн удаления: окно с вопросом,
 * названием записи и последствиями. Окно названо по title, описание связано с ним
 */
export function Confirm({
  trigger,
  title,
  subject,
  description,
  confirmLabel,
  confirmVariant = "danger",
  onConfirm,
}: ConfirmProps) {
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger asChild>{trigger}</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className={OVERLAY} />
        <AlertDialog.Content className={`${CONTENT} w-[min(420px,92vw)] overflow-y-auto p-6`}>
          <AlertDialog.Title className="text-lg font-semibold">{title}</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-sm text-muted">
            {subject ? (
              <>
                <span className="block font-medium break-words text-ink">«{subject}»</span>{" "}
              </>
            ) : null}
            {description}
          </AlertDialog.Description>
          <div className="mt-6 flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button>Отмена</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <Button variant={confirmVariant} onClick={onConfirm}>
                {confirmLabel}
              </Button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
