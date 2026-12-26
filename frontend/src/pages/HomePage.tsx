import { Link } from "react-router";

import { useServicesHealth, type Availability } from "@/api/useServicesHealth";
import { type Section, sectionHome } from "@/app/sections";
import { sectionHealthServices, useConnectedSections } from "@/app/useConnectedSections";
import { Badge, BrandMark, FOCUS_RING, PageTitle, SectionIcon } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatDay } from "@/lib/dates";
import { ThemeDecoration } from "@/theme";

/** Меню входа: плитки разделов, как полка игр в Steam; на телефоне — сетка значков, как в iOS */
export function HomePage() {
  const today = formatDay(new Date());
  const { availabilityOfAll, isConnected } = useServicesHealth();
  const sections = useConnectedSections();
  return (
    <div className="h-full overflow-y-auto">
      <div className="relative h-24 overflow-hidden border-b md:h-36 border-line bg-[radial-gradient(circle_at_20%_30%,var(--color-cover-a)_0,transparent_45%),radial-gradient(circle_at_80%_20%,var(--color-cover-b)_0,transparent_40%),radial-gradient(circle_at_60%_90%,var(--color-cover-c)_0,transparent_45%)]">
        <div className="absolute inset-0 bg-[radial-gradient(color-mix(in_srgb,var(--color-ink)_8%,transparent)_1px,transparent_1px)] bg-size-[18px_18px]" />
        <ThemeDecoration slot="homeCover" />
      </div>
      <div className="mx-auto max-w-6xl px-4 pb-10 md:px-8">
        {/* Знак заходит на обложку, как значок страницы в Notion */}
        <BrandMark size="lg" className="relative -mt-8 block drop-shadow-xl" />
        <p className="mt-3 text-sm text-muted">{today}</p>
        <PageTitle className="mt-1 text-3xl md:text-4xl">С чего начнём?</PageTitle>
        <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4">
          {sections.map((section) => (
            <SectionCard
              key={section.id}
              section={section}
              availability={availabilityOfAll(sectionHealthServices(section, isConnected))}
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
  const Watermark = section.icon;
  return (
    <Link
      to={sectionHome(section)}
      className={cn(
        "group relative isolate flex flex-col gap-3 overflow-hidden rounded-xl border border-line bg-panel p-4",
        "transition duration-300 ease-spring hover:-translate-y-1 hover:border-faint/60 hover:shadow-xl active:scale-[0.98]",
        FOCUS_RING,
        section.glow,
      )}
    >
      {/* Отсвет цветом раздела и крупный значок в углу разгораются под курсором */}
      <span
        aria-hidden
        className={cn(
          "absolute inset-0 -z-10 bg-linear-to-br opacity-10 transition-opacity duration-300 group-hover:opacity-25",
          section.tone,
        )}
      />
      <Watermark
        aria-hidden
        className="absolute -right-5 -bottom-5 -z-10 size-28 text-ink opacity-[0.05] transition duration-500 ease-spring group-hover:scale-110 group-hover:opacity-10"
      />
      <div className="flex items-start justify-between gap-2">
        <SectionIcon section={section} size="lg" />
        {availability === "offline" ? <Badge tone="danger">нет связи</Badge> : null}
      </div>
      <div>
        <h2 className="font-semibold">{section.title}</h2>
        <p className="mt-1 hidden text-sm text-muted sm:line-clamp-3">{section.description}</p>
      </div>
    </Link>
  );
}
