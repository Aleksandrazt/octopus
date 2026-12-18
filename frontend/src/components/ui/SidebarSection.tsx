import type { ReactNode } from "react";

interface SidebarSectionProps {
  readonly icon: ReactNode;
  readonly title: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}

/** Блок боковой колонки: значок, заголовок, действие справа и содержимое */
export function SidebarSection({ icon, title, action, children }: SidebarSectionProps) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="flex h-8 items-center gap-2 text-sm font-semibold">
        {icon}
        {title}
        <span className="ml-auto">{action}</span>
      </h2>
      {children}
    </section>
  );
}
