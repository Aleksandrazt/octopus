import { Suspense } from "react";

import { type SlotContracts, slotFills, type SlotName } from "./slotRegistry";

interface SlotProps<N extends SlotName> {
  readonly name: N;
  readonly props: SlotContracts[N];
}

/**
 * Место, куда другие разделы встраивают свои компоненты. Компоненты гостей грузятся
 * отдельными чанками, поэтому до загрузки слот пуст
 */
export function Slot<N extends SlotName>({ name, props }: SlotProps<N>) {
  return (
    <Suspense fallback={null}>
      {slotFills(name).map((Fill, index) => (
        // Список задаётся при сборке приложения и не меняется: порядок и есть ключ
        <Fill key={index} {...props} />
      ))}
    </Suspense>
  );
}
