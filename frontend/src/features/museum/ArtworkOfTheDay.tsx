import { Landmark, Shuffle } from "lucide-react";
import { Link } from "react-router";

import { useServicesHealth } from "@/api/useServicesHealth";
import { IconButton } from "@/components/ui/Button";
import { SidebarSection } from "@/components/ui/SidebarSection";
import { today } from "@/lib/dates";

import { ArtworkImage } from "./Artwork";
import { useAnotherWork, useDailyWork } from "./hooks";
import { coverOf, workByline } from "./options";

/**
 * Работа дня из личного музея в дневнике, как случайная цитата: весь день одна,
 * «Другая работа» показывает случайную. Без музея или без работ блока нет
 */
export function ArtworkOfTheDay() {
  const connected = useServicesHealth().availabilityOf("museum") === "online";
  const { data: daily } = useDailyWork(today(), connected);
  const another = useAnotherWork();
  const work = another.data ?? daily;
  if (!connected || !work) {
    return null;
  }
  const byline = workByline(work);
  return (
    <SidebarSection
      icon={<Landmark className="size-4 text-section-museum" />}
      title="Работа дня"
      action={
        <IconButton
          label="Другая работа"
          disabled={another.isPending}
          onClick={() => another.mutate(work.id)}
        >
          <Shuffle className="size-4" />
        </IconButton>
      }
    >
      <Link
        to={`/museum/works/${work.id}`}
        className="group block overflow-hidden rounded-lg bg-gradient-to-br from-section-museum/15 to-section-museum-deep/10 p-3 hover:opacity-90"
      >
        <figure className="flex flex-col gap-2">
          <div className="rounded-md bg-black/30 p-2">
            <ArtworkImage
              imageId={coverOf(work)}
              alt={work.title}
              fit="contain"
              className="max-h-72 w-full"
            />
          </div>
          <figcaption>
            <p className="font-serif text-base leading-tight font-semibold italic">{work.title}</p>
            {byline ? <p className="text-right text-sm text-muted">— {byline}</p> : null}
          </figcaption>
        </figure>
      </Link>
    </SidebarSection>
  );
}
