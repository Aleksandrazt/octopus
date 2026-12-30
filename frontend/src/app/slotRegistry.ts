import type { ComponentType } from "react";

import type { ServiceName } from "@/api/services";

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
  /** Запись раздела с этим изображением: публикация, позиция трекера, работа музея */
  readonly group?: string;
  /**
   * Метки для отбора при выборе картинок: теги с решёткой («#море») и виды записи
   * («Из трекера», «Фильм»). Без меток картинка видна только без отбора
   */
  readonly labels?: ReadonlyArray<string>;
}

/** Работа с изображениями, например из личного музея */
export interface SharedPicture {
  readonly title: string;
  /** Общая подпись изображений: «название, автор» */
  readonly caption: string;
  readonly images: ReadonlyArray<SharedImage>;
}

/** Фото дневника вместе с днём записи, в которой оно лежит */
export interface DatedImage extends SharedImage {
  /** День записи, YYYY-MM-DD */
  readonly day: string;
}

/** Слот без данных: компоненту хватает своего раздела */
type NoSlotProps = Readonly<Record<never, never>>;

/** Имя слота → данные, которые хозяин передаёт встроенному компоненту */
export interface SlotContracts {
  /** Боковая колонка календаря дневника, между цитатой и «В этот день» */
  readonly diaryCalendarAside: NoSlotProps;
  /** Вкладка «Ачивки» дневника */
  readonly diaryAchievements: NoSlotProps;
  /** Вкладка «Мудборды» дневника; папки открываются под адресом вкладки */
  readonly diaryMoodboards: { readonly basePath: string };
  /** Кнопки у фото дневника с выбранным тегом; видео сюда не попадают */
  readonly diaryTaggedPhotosActions: {
    readonly tag: string;
    readonly photos: ReadonlyArray<DatedImage>;
    /** Удалить фото из записи дневника, не перечитывая страницу */
    readonly removePhoto: (photoId: string) => Promise<void>;
    /** Перечитать дневник после удаления фото */
    readonly refresh: () => Promise<void>;
  };
  /** Кнопки в шапке дня плана */
  readonly plannerDayActions: { readonly day: string };
  /** Рабочий план на неделю дня day; без гостя у плана дня нет переключателя */
  readonly plannerWorkWeek: { readonly day: string };
  /** Кнопки в форме позиции трекера */
  readonly trackerItemActions: { readonly itemId: string };
  /** Ссылки на записи других разделов о позиции трекера, одной строкой в шапке её окна */
  readonly trackerItemLinks: { readonly itemId: string };
  /** Картинки других разделов под кадрами позиции трекера */
  readonly trackerItemGallery: { readonly itemId: string; readonly title: string };
  /** Ссылка с мудборда или папки мудбордов на её позицию трекера */
  readonly moodboardTrackerLink: { readonly itemId: string };
  /** Поле выбора позиции трекера в окне мудборда или папки */
  readonly moodboardTrackerPicker: {
    readonly itemId: string | null;
    readonly onChange: (itemId: string | null) => void;
  };
  /** Кнопки у ссылки на источник публикации; гость сам узнаёт свой источник по ключу */
  readonly publicationSourceActions: {
    readonly publicationId: string;
    readonly sourceKey: string;
    /** Досохранить правки редактора: гость читает публикацию с сервера */
    readonly flush: () => Promise<void>;
    /** Показать в редакторе то, что гость добавил в публикацию на сервере */
    readonly refresh: () => Promise<void>;
  };
  /** Отбор публикаций из трекера по виду позиции: фильм, книга, игра */
  readonly publicationTypeFilter: {
    /** Типы, которые есть у публикаций */
    readonly types: ReadonlyArray<string>;
    readonly selected: string | undefined;
    readonly onChoose: (type: string | undefined) => void;
    /** Перечитать публикации после того, как гость сверил их типы на сервере */
    readonly refresh: () => Promise<void>;
  };
  /** Название выбранного типа на кнопке отбора публикаций; без выбора — пустая строка */
  readonly publicationTypeName: {
    readonly selected: string;
    readonly refresh: () => Promise<void>;
  };
  /** Кнопки на странице работы музея */
  readonly museumWorkActions: { readonly picture: SharedPicture };
  /** Вкладка «Перенос данных» командного центра */
  readonly centerTransfer: NoSlotProps;
  /** Плашки в шапке командного центра */
  readonly centerHeader: NoSlotProps;
  /** Панель над журналом выбранного сервиса в командном центре */
  readonly centerServiceLog: { readonly service: string };
}

export type SlotName = keyof SlotContracts;

type SlotFill<N extends SlotName> = ComponentType<SlotContracts[N]>;

/** Компонент гостя и сервис, без которого он не работает */
export interface SlotEntry<N extends SlotName> {
  /** Номер регистрации: постоянный ключ гостя, даже когда соседние гости спрятаны */
  readonly key: number;
  readonly fill: SlotFill<N>;
  /** Сервис гостя за Gateway: если он отключён на стенде, слот компонент не показывает */
  readonly service?: ServiceName;
}

type SlotFills = { readonly [N in SlotName]: Array<SlotEntry<N>> };

function emptyFills(): SlotFills {
  return {
    diaryCalendarAside: [],
    diaryAchievements: [],
    diaryMoodboards: [],
    diaryTaggedPhotosActions: [],
    plannerDayActions: [],
    plannerWorkWeek: [],
    trackerItemActions: [],
    trackerItemLinks: [],
    trackerItemGallery: [],
    moodboardTrackerLink: [],
    moodboardTrackerPicker: [],
    publicationSourceActions: [],
    publicationTypeFilter: [],
    publicationTypeName: [],
    museumWorkActions: [],
    centerTransfer: [],
    centerHeader: [],
    centerServiceLog: [],
  };
}

let fills = emptyFills();
let registered = 0;

/**
 * Добавить компонент раздела в слот; слот показывает компоненты в порядке регистрации.
 * service — сервис гостя: пока он отключён на стенде, компонента в слоте нет
 */
export function registerSlotFill<N extends SlotName>(
  name: N,
  fill: SlotFill<N>,
  service?: ServiceName,
): void {
  const list: Array<SlotEntry<N>> = fills[name];
  if (!list.some((entry) => entry.fill === fill)) {
    registered += 1;
    list.push({ key: registered, fill, service });
  }
}

/** Гости слота, чей сервис подключён; гость без сервиса работает всегда */
export function slotEntries<N extends SlotName>(
  name: N,
  isConnected: (service: ServiceName) => boolean = () => true,
): ReadonlyArray<SlotEntry<N>> {
  const list: ReadonlyArray<SlotEntry<N>> = fills[name];
  return list.filter((entry) => entry.service === undefined || isConnected(entry.service));
}

/** Компоненты гостей слота, чей сервис подключён */
export function slotFills<N extends SlotName>(
  name: N,
  isConnected?: (service: ServiceName) => boolean,
): ReadonlyArray<SlotFill<N>> {
  return slotEntries(name, isConnected).map((entry) => entry.fill);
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
