import { optionClassName } from "@/components/ui/styles";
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
          className={optionClassName(
            false,
            cn(
              "size-8 px-0",
              value !== null &&
                rating <= value &&
                "bg-rating/20 font-medium text-rating hover:bg-rating/30 hover:text-rating",
            ),
          )}
        >
          {rating}
        </button>
      ))}
    </div>
  );
}
