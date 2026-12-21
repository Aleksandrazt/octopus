import { Select } from "@/components/ui/Field";
import { cn } from "@/lib/cn";

import type { TrackedPass } from "./api";

/** Значение списка для нынешнего раза: у прошлых — UUID записи истории */
const CURRENT = "";

interface PassSelectProps {
  readonly passes: ReadonlyArray<TrackedPass>;
  readonly value: string | null;
  readonly onChange: (passId: string | null) => void;
  readonly className?: string;
}

/** Выбор раза позиции: «Раз 1», «Раз 2», …, «Сейчас»; прошлые разы — только просмотр */
export function PassSelect({ passes, value, onChange, className }: PassSelectProps) {
  return (
    <Select
      aria-label="Какой раз показать"
      value={value ?? CURRENT}
      onChange={(event) => onChange(event.target.value || null)}
      className={cn("w-auto", className)}
    >
      {passes.map((record, index) => (
        <option key={record.id} value={record.id}>
          Раз {index + 1}
        </option>
      ))}
      <option value={CURRENT}>Сейчас</option>
    </Select>
  );
}
