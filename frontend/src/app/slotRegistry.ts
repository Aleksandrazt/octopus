import type { ComponentType } from "react";

/**
 * Точки встраивания между разделами. Раздел-хозяин показывает слот и передаёт в него
 * данные по контракту ниже, а другой раздел регистрирует для слота свой компонент в
 * src/app/extensions.ts. Так разделы не импортируют друг друга: без раздела-гостя слот
 * просто пуст, без раздела-хозяина его компонент никто не показывает
 */

/** Изображение, которое раздел отдаёт другому разделу */
export interface SharedImage {
  readonly id: string;
  /** Адрес файла изображения */
  readonly src: string;
  readonly contentType: string;
  /** Своя подпись изображения; пустая — взять общую подпись */
  readonly caption: string;
  /** Ключ источника: повторная передача того же изображения его не дублирует */
  readonly sourceKey: string;
}

/** Работа с изображениями, например из личного музея */
export interface SharedPicture {
  readonly title: string;
  /** Общая подпись изображений: «название, автор» */
  readonly caption: string;
  readonly images: ReadonlyArray<SharedImage>;
}

/** Слот без данных: компоненту хватает своего раздела */
type NoSlotProps = Readonly<Record<never, never>>;

/** Имя слота → данные, которые хозяин передаёт встроенному компоненту */
export interface SlotContracts {
  /** Боковая колонка календаря дневника, между цитатой и «В этот день» */
  readonly diaryCalendarAside: NoSlotProps;
  /** Вкладка «Ачивки» дневника */
  readonly diaryAchievements: NoSlotProps;
  /** Кнопки в шапке дня плана */
  readonly plannerDayActions: { readonly day: string };
  /** Кнопки в форме позиции трекера */
  readonly trackerItemActions: { readonly itemId: string };
  /** Кнопки на странице работы музея */
  readonly museumWorkActions: { readonly picture: SharedPicture };
  /** Вкладка «Перенос данных» командного центра */
  readonly centerTransfer: NoSlotProps;
  /** Панель над журналом выбранного сервиса в командном центре */
  readonly centerServiceLog: { readonly service: string };
}

export type SlotName = keyof SlotContracts;

type SlotFill<N extends SlotName> = ComponentType<SlotContracts[N]>;

type SlotFills = { readonly [N in SlotName]: Array<SlotFill<N>> };

function emptyFills(): SlotFills {
  return {
    diaryCalendarAside: [],
    diaryAchievements: [],
    plannerDayActions: [],
    trackerItemActions: [],
    museumWorkActions: [],
    centerTransfer: [],
    centerServiceLog: [],
  };
}

let fills = emptyFills();

/** Добавить компонент раздела в слот; слот показывает компоненты в порядке регистрации */
export function registerSlotFill<N extends SlotName>(name: N, fill: SlotFill<N>): void {
  const list: Array<SlotFill<N>> = fills[name];
  if (!list.includes(fill)) {
    list.push(fill);
  }
}

export function slotFills<N extends SlotName>(name: N): ReadonlyArray<SlotFill<N>> {
  return fills[name];
}

/** Есть ли кому заполнить слот: без этого хозяин прячет, например, пустую вкладку */
export function hasSlotFills(name: SlotName): boolean {
  return fills[name].length > 0;
}

/** Очистить реестр; нужно тестам, которые проверяют раздел без гостей */
export function resetSlotFills(): SlotFills {
  const previous = fills;
  fills = emptyFills();
  return previous;
}

/** Вернуть реестр, сохранённый resetSlotFills */
export function restoreSlotFills(saved: SlotFills): void {
  fills = saved;
}
