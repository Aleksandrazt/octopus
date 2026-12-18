import { Megaphone, StickyNote } from "lucide-react";

import { HeaderTabs, type HeaderTab } from "@/components/ui";

const TABS = [
  { to: "/publications", label: "Публикации", icon: Megaphone },
  { to: "/notes", label: "Заметки", icon: StickyNote },
] as const satisfies ReadonlyArray<HeaderTab>;

/** Вкладки раздела «Заметки и публикации»: два сервиса, одна шапка */
export function WritingTabs() {
  return <HeaderTabs label="Заметки и публикации" tabs={TABS} />;
}
