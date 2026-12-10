import { format } from "date-fns";
import { ru } from "date-fns/locale/ru";
import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router";

import { useServicesHealth, type Availability } from "@/api/useServicesHealth";
import { SECTION_LIST, type Section } from "@/app/sections";
import { SectionIcon } from "@/components/ui/SectionIcon";
import { cn } from "@/lib/cn";

/** Меню входа: выбор раздела карточками, как галерея в Notion */
export function HomePage() {
  const today = format(new Date(), "EEEE, d MMMM", { locale: ru });
  const { availabilityOfAll } = useServicesHealth();
  return (
    <div className="h-full overflow-y-auto">
      <div className="relative h-28 overflow-hidden md:h-44 border-b border-line bg-[radial-gradient(circle_at_20%_30%,#1e3a8a_0,transparent_45%),radial-gradient(circle_at_80%_20%,#7c2d12_0,transparent_40%),radial-gradient(circle_at_60%_90%,#065f46_0,transparent_45%)]">
        <div className="absolute inset-0 bg-[radial-gradient(#ffffff14_1px,transparent_1px)] bg-size-[18px_18px]" />
      </div>
      <div className="mx-auto max-w-5xl px-5 pb-16 md:px-10">
        <p className="mt-8 text-sm text-muted first-letter:uppercase">{today}</p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight md:text-4xl">С чего начнём?</h1>
        <p className="mt-2 text-muted">Выбери раздел. Его всегда можно сменить в боковой панели.</p>
        <div className="mt-8 grid grid-cols-1 md:mt-10 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {SECTION_LIST.map((section) => (
            <SectionCard
              key={section.id}
              section={section}
              availability={availabilityOfAll(section.services)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

interface SectionCardProps {
  readonly section: Section;
  readonly availability: Availability;
}

function SectionCard({ section, availability }: SectionCardProps) {
  return (
    <Link
      to={`/${section.id}`}
      className={cn(
        "group relative flex flex-col gap-4 rounded-xl border border-line bg-panel p-5 transition",
        "hover:-translate-y-0.5 hover:border-white/20 hover:bg-raised hover:shadow-xl",
        section.glow,
      )}
    >
      <div className="flex items-start justify-between">
        <SectionIcon section={section} size="lg" />
        <span className="flex items-center gap-2">
          {availability === "offline" ? <Badge tone="text-red-300">нет связи</Badge> : null}
          {section.ready ? (
            <ArrowUpRight className="size-4 text-faint transition group-hover:text-ink" />
          ) : (
            <Badge tone="text-faint">скоро</Badge>
          )}
        </span>
      </div>
      <div>
        <h2 className="font-semibold">{section.title}</h2>
        <p className="mt-1 text-sm text-muted">{section.description}</p>
      </div>
    </Link>
  );
}

function Badge({ tone, children }: { readonly tone: string; readonly children: string }) {
  return (
    <span className={cn("rounded-full border border-line px-2 py-0.5 text-[11px]", tone)}>
      {children}
    </span>
  );
}
