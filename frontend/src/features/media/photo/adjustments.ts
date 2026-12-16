import { clamp } from "../region";

/** Ручные настройки фото; все значения в процентах, у двусторонних от −100 до +100 */
export interface Adjustments {
  readonly exposure: number;
  readonly contrast: number;
  readonly highlights: number;
  readonly shadows: number;
  readonly saturation: number;
  readonly warmth: number;
  readonly tint: number;
  readonly fade: number;
  readonly sharpen: number;
  readonly grain: number;
  readonly vignette: number;
  /** Тонирование теней и светов: оттенок в градусах и сила в процентах */
  readonly shadowHue: number;
  readonly shadowTone: number;
  readonly highlightHue: number;
  readonly highlightTone: number;
}

export type AdjustmentKey = keyof Adjustments;

export const NEUTRAL: Adjustments = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  saturation: 0,
  warmth: 0,
  tint: 0,
  fade: 0,
  sharpen: 0,
  grain: 0,
  vignette: 0,
  shadowHue: 220,
  shadowTone: 0,
  highlightHue: 40,
  highlightTone: 0,
};

export interface SliderSpec {
  readonly key: AdjustmentKey;
  readonly label: string;
  readonly min: number;
  readonly max: number;
}

const bipolar = (key: AdjustmentKey, label: string): SliderSpec => ({
  key,
  label,
  min: -100,
  max: 100,
});
const amount = (key: AdjustmentKey, label: string): SliderSpec => ({
  key,
  label,
  min: 0,
  max: 100,
});

/** Группы ползунков на вкладке «Настройки», в порядке, привычном по мобильным редакторам */
export const SLIDER_GROUPS: ReadonlyArray<{
  readonly title: string;
  readonly sliders: ReadonlyArray<SliderSpec>;
}> = [
  {
    title: "Свет",
    sliders: [
      bipolar("exposure", "Экспозиция"),
      bipolar("contrast", "Контраст"),
      bipolar("highlights", "Светлые"),
      bipolar("shadows", "Тени"),
    ],
  },
  {
    title: "Цвет",
    sliders: [
      bipolar("saturation", "Насыщенность"),
      bipolar("warmth", "Температура"),
      bipolar("tint", "Оттенок"),
    ],
  },
  {
    title: "Эффекты",
    sliders: [
      amount("fade", "Выцветание"),
      amount("sharpen", "Резкость"),
      amount("grain", "Зерно"),
      amount("vignette", "Виньетка"),
    ],
  },
];

/** Оттенки для тонирования: как цветные кружки в мобильных редакторах */
export const TONE_HUES = [
  { hue: 0, label: "Красный" },
  { hue: 28, label: "Оранжевый" },
  { hue: 48, label: "Жёлтый" },
  { hue: 110, label: "Зелёный" },
  { hue: 175, label: "Бирюзовый" },
  { hue: 215, label: "Синий" },
  { hue: 270, label: "Фиолетовый" },
  { hue: 320, label: "Розовый" },
] as const;

/** Фильтр — готовый набор настроек; сила фильтра масштабирует его вклад */
export interface Preset {
  readonly id: string;
  readonly name: string;
  /** Короткая метка на миниатюре, как у плёночных пресетов */
  readonly code: string;
  readonly values: Partial<Adjustments>;
}

export const ORIGINAL_PRESET_ID = "none";

/** Свои фильтры в духе плёнки: тёплые, холодные, выцветшие и чёрно-белые */
const ORIGINAL_PRESET: Preset = { id: ORIGINAL_PRESET_ID, name: "Оригинал", code: "—", values: {} };

export const PRESETS: ReadonlyArray<Preset> = [
  ORIGINAL_PRESET,
  {
    id: "peach",
    name: "Персик",
    code: "P1",
    values: {
      warmth: 18,
      tint: 6,
      fade: 14,
      contrast: -8,
      saturation: -6,
      highlights: -10,
      shadowHue: 20,
      shadowTone: 18,
      highlightHue: 35,
      highlightTone: 14,
      grain: 12,
    },
  },
  {
    id: "honey",
    name: "Мёд",
    code: "H2",
    values: {
      warmth: 30,
      exposure: 4,
      contrast: 6,
      saturation: 8,
      highlightHue: 42,
      highlightTone: 24,
      shadowHue: 25,
      shadowTone: 10,
      vignette: 18,
    },
  },
  {
    id: "mint",
    name: "Мята",
    code: "M3",
    values: {
      warmth: -10,
      tint: -12,
      fade: 18,
      saturation: -14,
      contrast: -6,
      shadowHue: 165,
      shadowTone: 26,
      highlightHue: 60,
      highlightTone: 8,
      grain: 10,
    },
  },
  {
    id: "morning",
    name: "Холодное утро",
    code: "C4",
    values: {
      warmth: -24,
      exposure: 6,
      contrast: 8,
      saturation: -18,
      fade: 10,
      shadowHue: 215,
      shadowTone: 28,
      highlights: -12,
    },
  },
  {
    id: "cinema",
    name: "Кино",
    code: "K5",
    values: {
      contrast: 18,
      saturation: -8,
      shadowHue: 190,
      shadowTone: 36,
      highlightHue: 32,
      highlightTone: 26,
      shadows: -10,
      vignette: 26,
      sharpen: 12,
    },
  },
  {
    id: "dust",
    name: "Пыль",
    code: "D6",
    values: {
      fade: 38,
      contrast: -18,
      saturation: -24,
      warmth: 8,
      highlights: -18,
      grain: 26,
      vignette: 12,
    },
  },
  {
    id: "pastel",
    name: "Пастель",
    code: "S7",
    values: {
      exposure: 10,
      fade: 26,
      contrast: -22,
      saturation: -10,
      highlightHue: 330,
      highlightTone: 14,
      shadowHue: 260,
      shadowTone: 14,
    },
  },
  {
    id: "seventies",
    name: "Семидесятые",
    code: "R8",
    values: {
      warmth: 26,
      tint: 10,
      fade: 24,
      saturation: -16,
      contrast: 4,
      shadowHue: 15,
      shadowTone: 26,
      highlightHue: 48,
      highlightTone: 20,
      grain: 30,
      vignette: 22,
    },
  },
  {
    id: "sunset",
    name: "Закат",
    code: "Z9",
    values: {
      warmth: 36,
      tint: 14,
      saturation: 16,
      contrast: 10,
      highlightHue: 18,
      highlightTone: 26,
      shadowHue: 285,
      shadowTone: 16,
      vignette: 16,
    },
  },
  {
    id: "vivid",
    name: "Сочный",
    code: "V10",
    values: { contrast: 20, saturation: 30, sharpen: 20, shadows: 10, highlights: -14 },
  },
  {
    id: "silver",
    name: "Серебро",
    code: "B1",
    values: { saturation: -100, fade: 22, contrast: -6, highlights: -10, grain: 22 },
  },
  {
    id: "noir",
    name: "Нуар",
    code: "B2",
    values: {
      saturation: -100,
      contrast: 42,
      shadows: -18,
      highlights: 12,
      sharpen: 18,
      vignette: 34,
      grain: 18,
    },
  },
  {
    id: "sepia",
    name: "Сепия",
    code: "B3",
    values: {
      saturation: -100,
      fade: 16,
      highlightHue: 38,
      highlightTone: 40,
      shadowHue: 25,
      shadowTone: 32,
      grain: 14,
    },
  },
];

const PRESET_BY_ID = new Map(PRESETS.map((preset) => [preset.id, preset]));

export function findPreset(id: string): Preset {
  return PRESET_BY_ID.get(id) ?? ORIGINAL_PRESET;
}

const HUE_KEYS = new Set<AdjustmentKey>(["shadowHue", "highlightHue"]);
const ADJUSTMENT_KEYS = Object.keys(NEUTRAL) as ReadonlyArray<AdjustmentKey>;
const SLIDER_BY_KEY = new Map(
  SLIDER_GROUPS.flatMap((group) => group.sliders).map((slider) => [slider.key, slider]),
);

/** Допустимый диапазон значения: у ползунков свой, у силы тонирования 0–100 */
function rangeOf(key: AdjustmentKey): readonly [number, number] {
  const slider = SLIDER_BY_KEY.get(key);
  return slider ? [slider.min, slider.max] : [0, 100];
}

type Merge = (preset: number, user: number) => number;

const addPercents: Merge = (preset, user) => preset + user;

/**
 * Насыщенность фильтра и ручная перемножаются: ручная правка поверх чёрно-белого
 * фильтра не возвращает цвет, как и в мобильных редакторах
 */
const multiplyPercents: Merge = (preset, user) => ((1 + preset / 100) * (1 + user / 100) - 1) * 100;

const MERGERS: Partial<Record<AdjustmentKey, Merge>> = { saturation: multiplyPercents };

/**
 * Итоговые значения: ручные настройки поверх фильтра, умноженного на силу (0–1).
 * Оттенок тонирования берётся ручной, если тонирование усилили вручную, иначе от фильтра
 */
export function combine(user: Adjustments, preset: Preset, strength: number): Adjustments {
  const mixed = Object.fromEntries(
    ADJUSTMENT_KEYS.map((key) => {
      const presetValue = preset.values[key];
      if (presetValue === undefined || HUE_KEYS.has(key)) {
        return [key, user[key]];
      }
      const [min, max] = rangeOf(key);
      const merge = MERGERS[key] ?? addPercents;
      return [key, clamp(merge(presetValue * strength, user[key]), min, max)];
    }),
  ) as Record<AdjustmentKey, number>;
  return {
    ...mixed,
    shadowHue: user.shadowTone > 0 ? user.shadowHue : (preset.values.shadowHue ?? user.shadowHue),
    highlightHue:
      user.highlightTone > 0
        ? user.highlightHue
        : (preset.values.highlightHue ?? user.highlightHue),
  };
}

export function isNeutral(values: Adjustments): boolean {
  return ADJUSTMENT_KEYS.every((key) => HUE_KEYS.has(key) || values[key] === NEUTRAL[key]);
}

/** Цвет тонирования по оттенку: насыщенный и средней яркости */
export function hueToRgb(hue: number): [number, number, number] {
  const channel = (offset: number) => {
    const k = (offset + hue / 30) % 12;
    return 0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [channel(0), channel(8), channel(4)];
}
