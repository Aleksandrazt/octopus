import {
  ArrowLeftRight,
  BookHeart,
  CalendarCheck,
  Camera,
  Clapperboard,
  FolderGit2,
  Gauge,
  HeartPulse,
  KeyRound,
  Landmark,
  Layers,
  type LucideIcon,
  Megaphone,
  Palette,
  Send,
  ShoppingBag,
  StickyNote,
} from "lucide-react";

/** Значки сервисов из Area в services/roadmap/enums.py; незнакомый сервис получает общий */
const AREA_ICONS: Readonly<Record<string, LucideIcon>> = {
  general: Layers,
  center: Gauge,
  development: FolderGit2,
  planner: CalendarCheck,
  notes: StickyNote,
  publications: Megaphone,
  diary: BookHeart,
  museum: Landmark,
  moodboards: Palette,
  care: HeartPulse,
  media: Camera,
  tracker: Clapperboard,
  wishlist: ShoppingBag,
  credentials: KeyRound,
  telegram: Send,
  exporter: ArrowLeftRight,
};

/** Значок сервиса для дерева и списков */
export function AreaIcon({
  area,
  className,
}: {
  readonly area: string;
  readonly className?: string;
}) {
  const Icon = AREA_ICONS[area] ?? Layers;
  return <Icon aria-hidden className={className} />;
}
