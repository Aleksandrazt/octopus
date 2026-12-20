import type { ServiceName } from "@/api/services";
import { useServicesHealth } from "@/api/useServicesHealth";

import type { SharedImage } from "./slotRegistry";

/**
 * Картинки, которые раздел отдаёт инструментам других разделов, например коллажу: фото
 * дневника, изображения работ музея. Раздел регистрирует источник в src/app/extensions.ts,
 * а инструмент берёт его отсюда и не импортирует сам раздел
 */
export interface ImageSource {
  /** Постоянный ключ источника, например diary */
  readonly key: string;
  /** Название вкладки выбора, например «Дневник» */
  readonly label: string;
  /** Сервис раздела за Gateway: пока он отключён на стенде, источника нет */
  readonly service: ServiceName;
  /** Недавние картинки раздела, новые первыми; видео и другие файлы сюда не попадают */
  readonly load: (signal?: AbortSignal) => Promise<ReadonlyArray<SharedImage>>;
}

let sources: ImageSource[] = [];

/** Добавить источник картинок; источники показываются в порядке регистрации */
export function registerImageSource(source: ImageSource): void {
  if (!sources.some(({ key }) => key === source.key)) {
    sources = [...sources, source];
  }
}

/** Источники, чей сервис подключён */
export function imageSources(
  isConnected: (service: ServiceName) => boolean = () => true,
): ReadonlyArray<ImageSource> {
  return sources.filter(({ service }) => isConnected(service));
}

/**
 * Источники картинок без отключённых на стенде разделов. Пока первый ответ Gateway не
 * пришёл, источников нет: так выбор не обращается к сервису, который может быть отключён
 */
export function useImageSources(): ReadonlyArray<ImageSource> {
  const { isChecking, isConnected } = useServicesHealth();
  return imageSources((service) => !isChecking && isConnected(service));
}
