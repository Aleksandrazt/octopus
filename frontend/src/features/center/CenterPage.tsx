import { ArrowLeftRight, Bug, ListChecks, ScrollText } from "lucide-react";
import { Navigate, useParams } from "react-router";

import { useServicesHealth } from "@/api/useServicesHealth";
import { HeaderTabs, SectionHeader, type HeaderTab, LoadingNote } from "@/components/ui";
import { SECTIONS } from "@/app/sections";
import { Slot } from "@/app/Slot";
import { RouteFallback } from "@/app/RouteFallback";
import { useSlotFills } from "@/app/useSlotFills";

import type { TaskKind } from "./api";
import { useRoadmap } from "./hooks";
import { LogsTab } from "./LogsTab";
import { TasksError, TasksTab } from "./TasksTab";

const TABS = ["plans", "bugs", "logs", "transfer"] as const;
type Tab = (typeof TABS)[number];

const HEADER_TABS: Readonly<Record<Tab, HeaderTab>> = {
  plans: { to: "/center/plans", label: "Планы", icon: ListChecks },
  bugs: { to: "/center/bugs", label: "Баги", icon: Bug },
  logs: { to: "/center/logs", label: "Логи", icon: ScrollText },
  transfer: { to: "/center/transfer", label: "Перенос данных", icon: ArrowLeftRight },
};

const TASK_TABS: Partial<Record<Tab, TaskKind>> = { plans: "plan", bugs: "bug" };

/** Сервис вкладок планов и багов: без него на стенде этих вкладок нет */
const ROADMAP_SERVICE = "roadmap";

/**
 * Вкладки, которые работают на стенде: планы и баги — с подключённым Roadmap, перенос
 * данных — с подключённым к слоту разделом переноса, логи ведёт сам Gateway
 */
function useAvailableTabs(): ReadonlyArray<Tab> {
  const { isChecking, isConnected } = useServicesHealth();
  const roadmap = !isChecking && isConnected(ROADMAP_SERVICE);
  const transfer = useSlotFills("centerTransfer").length > 0;
  const available: Readonly<Record<Tab, boolean>> = {
    plans: roadmap,
    bugs: roadmap,
    logs: true,
    transfer,
  };
  return TABS.filter((tab) => available[tab]);
}

function isTab(tabs: ReadonlyArray<Tab>, value: string | undefined): value is Tab {
  return tabs.some((tab) => tab === value);
}

/** Командный центр: планы и баги по сервисам, логи сервисов и перенос данных */
export function CenterPage() {
  const { tab } = useParams();
  const { isChecking } = useServicesHealth();
  const tabs = useAvailableTabs();
  // Пока Gateway не ответил, вкладки неизвестны: не уводим со ссылки на них и не грузим планы
  if (isChecking) return <RouteFallback />;
  if (!isTab(tabs, tab)) {
    return <Navigate replace to={HEADER_TABS[tabs[0] ?? "logs"].to} />;
  }
  return (
    <div className="flex h-full flex-col">
      <SectionHeader
        section={SECTIONS.center}
        tabs={
          <HeaderTabs
            label="Вкладки командного центра"
            tabs={tabs.map((name) => HEADER_TABS[name])}
          />
        }
        actions={<Slot name="centerHeader" props={{}} />}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-6 md:px-8">
          <TabContent tab={tab} />
        </div>
      </div>
    </div>
  );
}

function TabContent({ tab }: { readonly tab: Tab }) {
  const kind = TASK_TABS[tab];
  if (kind) return <TasksContent kind={kind} />;
  return tab === "logs" ? <LogsTab /> : <Slot name="centerTransfer" props={{}} />;
}

function TasksContent({ kind }: { readonly kind: TaskKind }) {
  const roadmap = useRoadmap();
  if (roadmap.isError) return <TasksError message={roadmap.error.message} />;
  if (!roadmap.data) return <LoadingNote />;
  return <TasksTab key={kind} roadmap={roadmap.data} kind={kind} />;
}
