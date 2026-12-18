import {
  ArrowLeftRight,
  BookHeart,
  CalendarCheck,
  Camera,
  Clapperboard,
  FolderGit2,
  KeyRound,
  HeartPulse,
  Landmark,
  ListChecks,
  type LucideIcon,
  Megaphone,
  Send,
  ShoppingBag,
  StickyNote,
} from "lucide-react";

import type { ServiceName } from "@/api/services";

export const SECTION_IDS = [
  "development",
  "planner",
  "notes",
  "publications",
  "diary",
  "museum",
  "care",
  "media",
  "tracker",
  "wishlist",
  "credentials",
  "telegram",
  "roadmap",
  "exporter",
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
    title: "Заметки",
    description: "Заметки, идеи и долгие цели: папки, теги, поиск, план дня и заготовки постов",
    icon: StickyNote,
    tone: "from-yellow-200 to-amber-500",
    glow: "shadow-yellow-400/30",
    services: ["notes"],
  },
  publications: {
    id: "publications",
    title: "Публикации",
    description: "Заготовки постов: редактор, картинки, цитаты, план и версии текста",
    icon: Megaphone,
    tone: "from-amber-300 to-orange-500",
    glow: "shadow-amber-500/30",
    services: ["publications"],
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
  telegram: {
    id: "telegram",
    title: "Telegram",
    description:
      "Бот для плана дня и трекера с телефона: состояние, журнал работы и пробное сообщение",
    icon: Send,
    tone: "from-sky-300 to-cyan-600",
    glow: "shadow-sky-400/30",
    services: ["telegram"],
  },
  roadmap: {
    id: "roadmap",
    title: "Планы",
    description: "Что сделано, что в работе и что впереди по документу прогресса проекта",
    icon: ListChecks,
    tone: "from-lime-300 to-green-600",
    glow: "shadow-lime-500/30",
    services: ["roadmap"],
  },
  exporter: {
    id: "exporter",
    title: "Перенос данных",
    description: "Архивы данных, импорт без дублей и установщик для переноса на другой компьютер",
    icon: ArrowLeftRight,
    tone: "from-violet-300 to-fuchsia-600",
    glow: "shadow-violet-500/30",
    services: ["exporter"],
  },
} as const satisfies Record<SectionId, Section>;

export const SECTION_LIST: ReadonlyArray<Section> = SECTION_IDS.map((id) => SECTIONS[id]);

export function isSectionId(value: string | undefined): value is SectionId {
  return SECTION_IDS.some((id) => id === value);
}
