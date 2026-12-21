import { X } from "lucide-react";
import { AlertDialog, Dialog as RadixDialog } from "radix-ui";
import type { ReactNode } from "react";

import { Button, IconButton } from "./Button";
import type { ButtonVariant } from "./styles";

const OVERLAY = "fixed inset-0 z-40 bg-black/60 backdrop-blur-sm";
const CONTENT =
  "fixed top-1/2 left-1/2 z-50 max-h-[90vh] -translate-x-1/2 -translate-y-1/2 overflow-y-auto " +
  "rounded-xl border border-line bg-panel p-6 shadow-2xl";

interface DialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description?: string;
  /** Закрывать кликом мимо окна: только для просмотра, где нечего потерять */
  readonly closeOnOutsideClick?: boolean;
  /** Сведения рядом с крестиком, например состояние автосохранения */
  readonly status?: ReactNode;
  /** Широкое окно почти на весь экран: проигрыватель видео, чтение книги */
  readonly wide?: boolean;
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

/**
 * Esc в раскрытом списке подсказок закрывает только список. Radix ловит Esc на
 * документе раньше самого поля, поэтому окно уступает ему здесь, а список закрывает поле
 */
function yieldEscapeToPopup(event: KeyboardEvent) {
  if (event.target instanceof Element && event.target.matches(EXPANDED_COMBOBOX)) {
    event.preventDefault();
  }
}

/**
 * Модальное окно на Radix: фокус, Esc и блокировку прокрутки берёт на себя библиотека.
 * По умолчанию клик мимо окна его не закрывает, закрывают крестик, «Отмена» и Esc
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  closeOnOutsideClick = false,
  status,
  wide = false,
  children,
}: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className={OVERLAY} />
        <RadixDialog.Content
          className={`${CONTENT} ${wide ? "w-[min(1200px,96vw)]" : "w-[min(560px,92vw)]"}`}
          onInteractOutside={closeOnOutsideClick ? undefined : keepOpen}
          onEscapeKeyDown={yieldEscapeToPopup}
          // Без описания окну не на что ссылаться: пустая ссылка путает экранного диктора
          {...(description ? {} : { "aria-describedby": undefined })}
        >
          <div className="mb-5 flex items-start justify-between gap-4">
            <div>
              <RadixDialog.Title className="text-lg font-semibold">{title}</RadixDialog.Title>
              {description ? (
                <RadixDialog.Description className="mt-1 text-sm text-muted">
                  {description}
                </RadixDialog.Description>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {status}
              <RadixDialog.Close asChild>
                <IconButton label="Закрыть">
                  <X className="size-4" />
                </IconButton>
              </RadixDialog.Close>
            </div>
          </div>
          {children}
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
        <AlertDialog.Content className={`${CONTENT} w-[min(420px,92vw)]`}>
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
