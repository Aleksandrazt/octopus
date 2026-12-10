import { Navigate, useParams } from "react-router";

import { SECTIONS, isSectionId } from "@/app/sections";
import { SectionIcon } from "@/components/ui/SectionIcon";

/** Заглушка раздела, интерфейс которого ещё не сделан */
export function SectionPlaceholder() {
  const { sectionId } = useParams();
  if (!isSectionId(sectionId)) {
    return <Navigate to="/" replace />;
  }
  const section = SECTIONS[sectionId];
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
      <SectionIcon section={section} size="lg" />
      <h1 className="text-2xl font-semibold">{section.title}</h1>
      <p className="max-w-sm text-muted">
        {section.description}. Интерфейс раздела появится в следующих задачах.
      </p>
    </div>
  );
}
