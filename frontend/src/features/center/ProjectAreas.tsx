import { Trash2 } from "lucide-react";

import { Confirm, IconButton } from "@/components/ui";

import type { Project } from "./api";
import { EditableText } from "./controls";
import { useAddArea, useDeleteArea, useRenameArea } from "./hooks";
import { NameForm } from "./NameForm";

/** «Общее» есть у каждого проекта: его нельзя переименовать или удалить */
const GENERAL_AREA = "general";

/** Части проекта: добавить, переименовать, удалить с переносом записей в «Общее» */
export function ProjectAreas({ project }: { readonly project: Project }) {
  const add = useAddArea(project.id);
  const rename = useRenameArea(project.id);
  const remove = useDeleteArea(project.id);
  return (
    <div className="flex flex-col gap-4">
      <NameForm
        label="Новая часть"
        submitLabel="Добавить"
        pending={add.isPending}
        onSubmit={(title, clear) => add.mutate(title, { onSuccess: clear })}
      />
      <ul aria-label="Список частей" className="flex flex-col divide-y divide-line/60">
        {project.areas.map(({ area, title }) => (
          <li key={area} className="group/row flex min-h-10 items-center gap-2 py-1 text-sm">
            {area === GENERAL_AREA ? (
              <span className="text-muted">{title}</span>
            ) : (
              <>
                <EditableText
                  value={title}
                  label={`часть «${title}»`}
                  editButton="always"
                  onSave={(next) => rename.mutate({ area, title: next })}
                  className="items-center break-words"
                />
                <Confirm
                  trigger={
                    <IconButton label={`Удалить часть «${title}»`} size="sm">
                      <Trash2 className="size-3.5" />
                    </IconButton>
                  }
                  title="Удалить часть?"
                  subject={title}
                  description="Её планы и баги переедут в «Общее»."
                  confirmLabel="Удалить"
                  onConfirm={() => remove.mutate(area)}
                />
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
