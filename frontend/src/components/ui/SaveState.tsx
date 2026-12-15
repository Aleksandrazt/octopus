import { cn } from "@/lib/cn";
import { saveStatus } from "@/lib/autosave";

interface SaveStateProps {
  readonly saving: boolean;
  readonly failed: boolean;
  readonly dirty: boolean;
  /** Повторить сохранение после ошибки */
  readonly onRetry: () => void;
  /** Подпись вместо статуса, например когда в полях ошибки и сохранять нечего */
  readonly note?: string;
}

/** Состояние автосохранения: «Сохранено», «Сохраняю…» или ошибка с повтором */
export function SaveState({ saving, failed, dirty, onRetry, note }: SaveStateProps) {
  const broken = failed && !saving;
  return (
    <>
      <span
        aria-live="polite"
        className={cn("text-xs text-faint", (broken || note) && "text-red-300")}
      >
        {note ?? saveStatus(saving, failed, dirty)}
      </span>
      {broken && !note ? (
        <button type="button" className="text-xs text-accent hover:underline" onClick={onRetry}>
          Сохранить ещё раз
        </button>
      ) : null}
    </>
  );
}
