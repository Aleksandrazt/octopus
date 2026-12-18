import { ArrowLeftRight, Bug, ListChecks, ScrollText } from "lucide-react";
import { Navigate, useParams } from "react-router";

import { HeaderTabs, SectionHeader, type HeaderTab } from "@/components/ui";
import { SECTIONS } from "@/app/sections";
import { ExporterPanel } from "@/features/exporter/ExporterPanel";

import type { TaskKind } from "./api";
import { useRoadmap } from "./hooks";
import { LogsTab } from "./LogsTab";
import { TasksError, TasksTab } from "./TasksTab";

const TABS = ["plans", "bugs", "logs", "transfer"] as const;
type Tab = (typeof TABS)[number];

const HEADER_TABS: ReadonlyArray<HeaderTab> = [
  { to: "/center/plans", label: "Планы", icon: ListChecks },
  { to: "/center/bugs", label: "Баги", icon: Bug },
  { to: "/center/logs", label: "Логи", icon: ScrollText },
  { to: "/center/transfer", label: "Перенос данных", icon: ArrowLeftRight },
];

const TASK_TABS: Partial<Record<Tab, TaskKind>> = { plans: "plan", bugs: "bug" };

function isTab(value: string | undefined): value is Tab {
  return TABS.some((tab) => tab === value);
}

/** Командный центр: планы и баги по сервисам, логи сервисов и перенос данных */
export function CenterPage() {
  const { tab } = useParams();
  if (!isTab(tab)) {
    return <Navigate replace to="/center/plans" />;
  }
  return (
    <div className="flex h-full flex-col">
      <SectionHeader
        section={SECTIONS.center}
        tabs={<HeaderTabs label="Вкладки командного центра" tabs={HEADER_TABS} labelFrom="md" />}
        hideTitleOnMobile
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
  return tab === "logs" ? <LogsTab /> : <ExporterPanel />;
}

function TasksContent({ kind }: { readonly kind: TaskKind }) {
  const roadmap = useRoadmap();
  if (roadmap.isError) return <TasksError message={roadmap.error.message} />;
  if (!roadmap.data) return <p className="text-muted">Загрузка…</p>;
  return <TasksTab key={kind} roadmap={roadmap.data} kind={kind} />;
}
