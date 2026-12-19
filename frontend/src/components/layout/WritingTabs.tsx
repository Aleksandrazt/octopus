import { Megaphone, StickyNote } from "lucide-react";

import type { ServiceName } from "@/api/services";
import { useServicesHealth } from "@/api/useServicesHealth";
import { HeaderTabs, type HeaderTab } from "@/components/ui";

interface WritingTab extends HeaderTab {
  /** Сервис вкладки: если он отключён на стенде, вкладки нет */
  readonly service: ServiceName;
}

const TABS = [
  { to: "/publications", label: "Публикации", icon: Megaphone, service: "publications" },
  { to: "/notes", label: "Заметки", icon: StickyNote, service: "notes" },
] as const satisfies ReadonlyArray<WritingTab>;

/** Вкладки раздела «Заметки и публикации»: два сервиса, одна шапка */
export function WritingTabs() {
  const { isConnected } = useServicesHealth();
  return (
    <HeaderTabs
      label="Заметки и публикации"
      tabs={TABS.filter((tab) => isConnected(tab.service))}
    />
  );
}
