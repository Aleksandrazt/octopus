import { DoorOpen, Images } from "lucide-react";
import type { ReactNode } from "react";

import { type HeaderTab, HeaderTabs, SectionHeader } from "@/components/ui";
import { SECTIONS } from "@/app/sections";

const TABS = [
  { to: "/museum", label: "Коллекция", icon: Images, end: true },
  { to: "/museum/halls", label: "Залы", icon: DoorOpen, end: false },
] as const satisfies ReadonlyArray<HeaderTab>;

/** Шапка музея с вкладками «Коллекция» и «Залы» и прокручиваемое содержимое */
export function MuseumLayout({
  actions,
  children,
}: {
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col">
      <SectionHeader
        section={SECTIONS.museum}
        tabs={<HeaderTabs label="Вид музея" tabs={TABS} />}
        actions={actions}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}
