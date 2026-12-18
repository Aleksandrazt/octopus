import {
  BookHeart,
  CalendarCheck,
  Camera,
  Clapperboard,
  FolderGit2,
  Gauge,
  KeyRound,
  HeartPulse,
  Landmark,
  type LucideIcon,
  ShoppingBag,
  StickyNote,
} from "lucide-react";

import type { ServiceName } from "@/api/services";

export const SECTION_IDS = [
  "development",
  "planner",
  "notes",
  "diary",
  "museum",
  "care",
  "media",
  "tracker",
  "wishlist",
  "credentials",
  "center",
] as const;

export type SectionId = (typeof SECTION_IDS)[number];

export interface Section {
  readonly id: SectionId;
  readonly title: string;
  readonly description: string;
  readonly icon: LucideIcon;
  /** Неоновый цвет раздела: плитка значка, свечение карточки и метка в боковом меню */
  readonly tone: string;
  readonly glow: string;
  /** Сервисы за Gateway, без которых раздел не работает */
  readonly services: ReadonlyArray<ServiceName>;
  /** Адреса вкладок вне /<id>, при которых пункт меню тоже подсвечен */
  readonly paths?: ReadonlyArray<string>;
  /** Куда ведёт пункт меню, если первой открывается не /<id> */
  readonly home?: string;
}

/** Адрес, который открывает пункт меню или карточка раздела */
export function sectionHome(section: Section): string {
  return section.home ?? `/${section.id}`;
}

/** Реестр разделов: меню входа и боковая панель строятся по нему, новый раздел — новая запись */
export const SECTIONS = {
  development: {
    id: "development",
    title: "Разработка",
    description: "Задачи Битрикс24 по проектам, репозитории и сценарий разработки",
    icon: FolderGit2,
    tone: "from-sky-400 to-blue-600",
    glow: "shadow-sky-500/30",
    services: ["development"],
  },
  planner: {
    id: "planner",
    title: "План дня",
    description:
      "События календаря Apple, свои и регулярные дела, подсказки из трекера и публикаций",
    icon: CalendarCheck,
    tone: "from-orange-300 to-red-500",
    glow: "shadow-orange-500/30",
    services: ["planner"],
  },
  notes: {
    id: "notes",
    title: "Заметки и публикации",
    description:
      "Заметки, идеи и цели по папкам и тегам, заготовки постов с редактором, цитатами и версиями",
    icon: StickyNote,
    tone: "from-yellow-200 to-amber-500",
    glow: "shadow-yellow-400/30",
    services: ["notes", "publications"],
    paths: ["/publications"],
    home: "/publications",
  },
  diary: {
    id: "diary",
    title: "Дневник",
    description: "Календарь заметок и фото, воспоминания и поиск фото по тегам",
    icon: BookHeart,
    tone: "from-rose-400 to-pink-600",
    glow: "shadow-rose-500/30",
    services: ["diary"],
  },
  museum: {
    id: "museum",
    title: "Личный музей",
    description: "Любимые картины, фото и другие работы: авторы, эпохи, теги и свои залы",
    icon: Landmark,
    tone: "from-amber-200 to-yellow-700",
    glow: "shadow-yellow-600/30",
    services: ["museum"],
  },
  care: {
    id: "care",
    title: "Здоровье и уход",
    description: "Уход за кожей по дням недели, витамины и лекарства с отметками, рецепты",
    icon: HeartPulse,
    tone: "from-rose-200 to-pink-600",
    glow: "shadow-pink-500/30",
    services: ["care"],
  },
  media: {
    id: "media",
    title: "Фото и видео",
    description:
      "Скриншоты с пометками, запись экрана со звуком и фоторедактор с плёночными фильтрами",
    icon: Camera,
    tone: "from-zinc-200 to-slate-500",
    glow: "shadow-slate-400/30",
    // Всё работает в браузере, сервисы за Gateway не нужны
    services: [],
  },
  tracker: {
    id: "tracker",
    title: "Трекер",
    description: "Фильмы, сериалы, аниме, игры и книги: статусы, оценки, кадры и топ авторов",
    icon: Clapperboard,
    tone: "from-indigo-400 to-purple-600",
    glow: "shadow-indigo-500/30",
    services: ["tracker"],
  },
  wishlist: {
    id: "wishlist",
    title: "Покупки",
    description: "Список желаний с ценами и ссылками, сортировка по цене, категории и приоритету",
    icon: ShoppingBag,
    tone: "from-emerald-300 to-teal-600",
    glow: "shadow-emerald-500/30",
    services: ["wishlist"],
  },
  credentials: {
    id: "credentials",
    title: "Учётные данные",
    description: "Пароли, ключи API и токены в зашифрованном хранилище",
    icon: KeyRound,
    tone: "from-cyan-300 to-sky-600",
    glow: "shadow-cyan-500/30",
    services: ["credentials"],
  },
  center: {
    id: "center",
    title: "Командный центр",
    description: "Планы и баги по сервисам, логи и нагрузка сервисов, перенос данных",
    icon: Gauge,
    tone: "from-lime-300 to-green-600",
    glow: "shadow-lime-500/30",
    services: ["roadmap"],
  },
} as const satisfies Record<SectionId, Section>;

export const SECTION_LIST: ReadonlyArray<Section> = SECTION_IDS.map((id) => SECTIONS[id]);

export function isSectionId(value: string | undefined): value is SectionId {
  return SECTION_IDS.some((id) => id === value);
}
