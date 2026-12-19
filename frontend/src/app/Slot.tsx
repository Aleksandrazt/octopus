import { Suspense } from "react";

import type { SlotContracts, SlotName } from "./slotRegistry";
import { useSlotFills } from "./useSlotFills";

interface SlotProps<N extends SlotName> {
  readonly name: N;
  readonly props: SlotContracts[N];
}

/**
 * Место, куда другие разделы встраивают свои компоненты. Компоненты гостей грузятся
 * отдельными чанками, поэтому до загрузки слот пуст. Гостя, чей сервис отключён на стенде,
 * в слоте нет
 */
export function Slot<N extends SlotName>({ name, props }: SlotProps<N>) {
  const fills = useSlotFills(name);
  return (
    <Suspense fallback={null}>
      {fills.map(({ key, fill: Fill }) => (
        <Fill key={key} {...props} />
      ))}
    </Suspense>
  );
}
