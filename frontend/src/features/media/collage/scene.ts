import {
  CENTERED,
  DEFAULT_LAYOUT_ID,
  findLayout,
  type CollageAspect,
  type Framing,
} from "./layouts";

/** Начертание подписи: шрифты системные, чтобы коллаж собирался без сети */
export interface CaptionStyle {
  readonly id: string;
  readonly title: string;
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
  readonly uppercase: boolean;
  /** Разрядка в долях размера шрифта */
  readonly tracking: number;
}

/** Стили подписей: новый стиль — новая запись */
export const CAPTION_STYLES: ReadonlyArray<CaptionStyle> = [
  {
    id: "elegant",
    title: "Изящный",
    family: "Georgia, 'Times New Roman', serif",
    weight: 400,
    italic: true,
    uppercase: false,
    tracking: 0,
  },
  {
    id: "script",
    title: "Рукописный",
    family: "'Segoe Script', 'Brush Script MT', 'Snell Roundhand', cursive",
    weight: 400,
    italic: false,
    uppercase: false,
    tracking: 0,
  },
  {
    id: "classic",
    title: "Журнальный",
    family: "Georgia, 'Times New Roman', serif",
    weight: 400,
    italic: false,
    uppercase: true,
    tracking: 0.18,
  },
  {
    id: "bold",
    title: "Жирный",
    family: "Inter, 'Segoe UI', system-ui, sans-serif",
    weight: 800,
    italic: false,
    uppercase: false,
    tracking: -0.01,
  },
  {
    id: "minimal",
    title: "Минимализм",
    family: "Inter, 'Segoe UI', system-ui, sans-serif",
    weight: 300,
    italic: false,
    uppercase: true,
    tracking: 0.32,
  },
  {
    id: "typewriter",
    title: "Машинка",
    family: "'Courier New', Courier, monospace",
    weight: 400,
    italic: false,
    uppercase: false,
    tracking: 0.02,
  },
];

const ELEGANT = CAPTION_STYLES[0] as CaptionStyle;

export function findCaptionStyle(id: string): CaptionStyle {
  return CAPTION_STYLES.find((style) => style.id === id) ?? ELEGANT;
}

/** Цвета фона коллажа и подписей: светлые и тёмные, как в ленте */
export const PALETTE = [
  "#ffffff",
  "#f5efe6",
  "#f3d9d4",
  "#d8e2d0",
  "#d6e4f0",
  "#1f1f1f",
  "#000000",
] as const;

export interface Caption {
  readonly id: number;
  readonly text: string;
  readonly styleId: string;
  /** Размер шрифта в пикселях макета */
  readonly size: number;
  readonly color: string;
  /** Центр подписи в долях холста */
  readonly x: number;
  readonly y: number;
  /** Полупрозрачная плашка под текстом */
  readonly plate: boolean;
  readonly shadow: boolean;
}

export const CAPTION_SIZE = { min: 24, max: 200, initial: 72 } as const;

/** Фото в ячейке: номер в подборке и то, как оно кадрировано */
export interface Slot {
  readonly photo: number | null;
  readonly framing: Framing;
}

export interface CollageScene {
  readonly layoutId: string;
  readonly aspect: CollageAspect;
  /** Отступ по краям и между фото в пикселях макета */
  readonly gap: number;
  /** Скругление углов фото */
  readonly radius: number;
  readonly background: string;
  readonly slots: ReadonlyArray<Slot>;
  readonly captions: ReadonlyArray<Caption>;
}

export const GAP_MAX = 80;
export const RADIUS_MAX = 120;

const EMPTY_SLOT: Slot = { photo: null, framing: CENTERED };

export const INITIAL_SCENE: CollageScene = {
  layoutId: DEFAULT_LAYOUT_ID,
  aspect: "4:5",
  gap: 12,
  radius: 0,
  background: PALETTE[0],
  slots: [],
  captions: [],
};

/** Ячейки сетки: недостающие пустые, лишние не теряются и вернутся при смене сетки */
export function slotsOf(scene: CollageScene): Slot[] {
  return findLayout(scene.layoutId).cells.map((_, index) => scene.slots[index] ?? EMPTY_SLOT);
}

/** Заменить ячейку, дополнив список пустыми до её номера */
export function withSlot(scene: CollageScene, index: number, slot: Slot): CollageScene {
  const slots = Array.from(
    { length: Math.max(scene.slots.length, index + 1) },
    (_, current) => scene.slots[current] ?? EMPTY_SLOT,
  );
  slots[index] = slot;
  return { ...scene, slots };
}

/** Разложить новые фото по пустым ячейкам сетки по порядку; фото без места ждут в подборке */
export function fillEmpty(scene: CollageScene, photos: ReadonlyArray<number>): CollageScene {
  const queue = [...photos];
  return slotsOf(scene).reduce((current, slot, index) => {
    if (slot.photo !== null || queue.length === 0) {
      return current;
    }
    return withSlot(current, index, { photo: queue.shift() ?? null, framing: CENTERED });
  }, scene);
}

/** Поменять фото двух ячеек местами вместе с кадрированием */
export function swapSlots(scene: CollageScene, first: number, second: number): CollageScene {
  const slots = slotsOf(scene);
  const a = slots[first];
  const b = slots[second];
  if (!a || !b) {
    return scene;
  }
  return withSlot(withSlot(scene, first, b), second, a);
}

/** Убрать фото из подборки и из всех ячеек */
export function forgetPhoto(scene: CollageScene, photo: number): CollageScene {
  return {
    ...scene,
    slots: scene.slots.map((slot) => (slot.photo === photo ? EMPTY_SLOT : slot)),
  };
}

/** Новая подпись по центру нижней трети: там она реже закрывает лица */
export function newCaption(id: number): Caption {
  return {
    id,
    text: "Подпись",
    styleId: ELEGANT.id,
    size: CAPTION_SIZE.initial,
    // Белый с тенью читается и на фото, и на тёмном фоне
    color: PALETTE[0],
    x: 0.5,
    y: 0.82,
    plate: false,
    shadow: true,
  };
}
