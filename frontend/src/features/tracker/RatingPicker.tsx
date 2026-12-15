import { cn } from "@/lib/cn";

import { MAX_RATING } from "./options";

const RATINGS = Array.from({ length: MAX_RATING }, (_, index) => index + 1);

interface RatingPickerProps {
  readonly value: number | null;
  readonly onChange: (rating: number | null) => void;
  readonly labelId: string;
}

/** Оценка от 1 до 10: повторный клик по выбранной снимает её */
export function RatingPicker({ value, onChange, labelId }: RatingPickerProps) {
  return (
    <div role="radiogroup" aria-labelledby={labelId} className="flex flex-wrap gap-1">
      {RATINGS.map((rating) => (
        <button
          key={rating}
          type="button"
          role="radio"
          aria-checked={value === rating}
          aria-label={`Оценка ${rating}`}
          onClick={() => onChange(value === rating ? null : rating)}
          className={cn(
            "inline-flex size-8 items-center justify-center rounded-md border border-line text-sm text-muted hover:text-ink",
            value !== null &&
              rating <= value &&
              "border-amber-400/70 bg-amber-400/15 text-amber-100",
          )}
        >
          {rating}
        </button>
      ))}
    </div>
  );
}
