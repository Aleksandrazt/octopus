/**
 * Передача картинки между инструментами раздела: «Открыть в фоторедакторе» из скриншота,
 * «Добавить пометки» из фоторедактора, кадр из записи экрана. Картинка забирается один раз
 */
export type HandoffTarget = "screenshot" | "photo";

const pending = new Map<HandoffTarget, Blob>();

export function handOff(target: HandoffTarget, image: Blob): void {
  pending.set(target, image);
}

export function takeHandoff(target: HandoffTarget): Blob | undefined {
  const image = pending.get(target);
  pending.delete(target);
  return image;
}
