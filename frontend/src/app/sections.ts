import {
  BookHeart,
  CalendarCheck,
  Camera,
  Clapperboard,
  FolderGit2,
  FolderKanban,
  Gauge,
  KeyRound,
  HeartPulse,
  Landmark,
  type LucideIcon,
  Palette,
  ShoppingBag,
  StickyNote,
} from "lucide-react";

import type { ServiceName } from "@/api/services";
import type { SectionAccent } from "@/theme";

/** У каждого раздела есть цвета в теме: раздел без токенов section-<id> не соберётся */
export const SECTION_IDS = [
  "development",
  "projects",
  "planner",
  "notes",
  "diary",
  "museum",
  "moodboards",
  "care",
  "media",
  "tracker",
  "wishlist",
  "credentials",
  "center",
] as const satisfies ReadonlyArray<SectionAccent>;

type SectionId = (typeof SECTION_IDS)[number];

export interface Section {
  readonly id: SectionId;
  readonly title: string;
  readonly description: string;
  readonly icon: LucideIcon;
  /**
   * Неоновый цвет раздела: плитка значка, свечение карточки и метка в боковом меню.
   * Берётся из токенов темы section-<id>, поэтому тема может перекрасить раздел
   */
  readonly tone: string;
  readonly glow: string;
  /** Сервисы за Gateway, без которых раздел не работает */
  readonly services: ReadonlyArray<ServiceName>;
  /**
   * Часть раздела ведёт сам Gateway: раздел есть и без своих сервисов, но без связи с
   * Gateway помечен «нет связи»
   */
  readonly usesGateway?: boolean;
  /**
   * Сервис раздела, у которого этот раздел открыт вкладкой: пока он подключён, своего пункта
   * в меню нет, а без него раздел остаётся отдельным
   */
  readonly tabOf?: ServiceName;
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
    tone: "from-section-development to-section-development-deep",
    glow: "shadow-section-development-deep/30",
    services: ["development"],
  },
  projects: {
    id: "projects",
    title: "Проекты",
    description: "Планы и баги каждого проекта по его частям, со скриншотами и прогрессом",
    icon: FolderKanban,
    tone: "from-section-projects to-section-projects-deep",
    glow: "shadow-section-projects-deep/30",
    services: ["roadmap"],
  },
  planner: {
    id: "planner",
    title: "План дня",
    description:
      "События календаря Apple, свои и регулярные дела, подсказки из трекера и публикаций",
    icon: CalendarCheck,
    tone: "from-section-planner to-section-planner-deep",
    glow: "shadow-section-planner-deep/30",
    services: ["planner"],
  },
  notes: {
    id: "notes",
    title: "Заметки и публикации",
    description:
      "Заметки, идеи и цели по папкам и тегам, заготовки постов с редактором, цитатами и версиями",
    icon: StickyNote,
    tone: "from-section-notes to-section-notes-deep",
    glow: "shadow-section-notes-deep/30",
    services: ["notes", "publications"],
    paths: ["/publications"],
    home: "/publications",
  },
  diary: {
    id: "diary",
    title: "Дневник",
    description: "Календарь заметок и фото, воспоминания и поиск фото по тегам",
    icon: BookHeart,
    tone: "from-section-diary to-section-diary-deep",
    glow: "shadow-section-diary-deep/30",
    services: ["diary"],
  },
  museum: {
    id: "museum",
    title: "Личный музей",
    description: "Любимые картины, фото и другие работы: авторы, эпохи, теги и свои залы",
    icon: Landmark,
    tone: "from-section-museum to-section-museum-deep",
    glow: "shadow-section-museum-deep/30",
    services: ["museum"],
  },
  moodboards: {
    id: "moodboards",
    title: "Мудборды",
    description: "Мудборды по темам в папках, связанные с книгами, фильмами и играми трекера",
    icon: Palette,
    tone: "from-section-moodboards to-section-moodboards-deep",
    glow: "shadow-section-moodboards-deep/30",
    services: ["moodboards"],
    // Вкладка дневника; отдельный раздел нужен только стенду без него
    tabOf: "diary",
  },
  care: {
    id: "care",
    title: "Здоровье и уход",
    description:
      "Уход за кожей по дням недели, витамины и лекарства с отметками, назначения врача, рецепты",
    icon: HeartPulse,
    tone: "from-section-care to-section-care-deep",
    glow: "shadow-section-care-deep/30",
    services: ["care"],
  },
  media: {
    id: "media",
    title: "Фото и видео",
    description:
      "Скриншоты с пометками, запись экрана со звуком и фоторедактор с плёночными фильтрами",
    icon: Camera,
    tone: "from-section-media to-section-media-deep",
    glow: "shadow-section-media-deep/30",
    // Всё работает в браузере, сервисы за Gateway не нужны
    services: [],
  },
  tracker: {
    id: "tracker",
    title: "Трекер",
    description: "Фильмы, сериалы, аниме, игры и книги: статусы, оценки, кадры и топ авторов",
    icon: Clapperboard,
    tone: "from-section-tracker to-section-tracker-deep",
    glow: "shadow-section-tracker-deep/30",
    services: ["tracker"],
  },
  wishlist: {
    id: "wishlist",
    title: "Покупки",
    description: "Список желаний с ценами и ссылками, сортировка по цене, категории и приоритету",
    icon: ShoppingBag,
    tone: "from-section-wishlist to-section-wishlist-deep",
    glow: "shadow-section-wishlist-deep/30",
    services: ["wishlist"],
  },
  credentials: {
    id: "credentials",
    title: "Учётные данные",
    description: "Пароли, ключи API и токены в зашифрованном хранилище",
    icon: KeyRound,
    tone: "from-section-credentials to-section-credentials-deep",
    glow: "shadow-section-credentials-deep/30",
    services: ["credentials"],
  },
  center: {
    id: "center",
    title: "Командный центр",
    description: "Планы и баги по сервисам, логи и нагрузка сервисов, перенос данных",
    icon: Gauge,
    tone: "from-section-center to-section-center-deep",
    glow: "shadow-section-center-deep/30",
    // Вкладки планов и переноса данных появляются вместе со своими сервисами, а логи ведёт
    // сам Gateway, поэтому раздел есть и без них
    services: ["roadmap", "exporter"],
    usesGateway: true,
  },
} as const satisfies Record<SectionId, Section>;

export const SECTION_LIST: ReadonlyArray<Section> = SECTION_IDS.map((id) => SECTIONS[id]);
