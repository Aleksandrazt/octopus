import { Trash2 } from "lucide-react";

import { IconButton } from "@/components/ui/Button";
import { Confirm } from "@/components/ui/Dialog";

import type { Project } from "./api";
import { useDeleteProject } from "./hooks";

interface DeleteProjectButtonProps {
  readonly project: Project;
  readonly size?: "sm" | "md";
  readonly className?: string;
  /** Вызывается после удаления, например чтобы уйти со страницы удалённого репозитория */
  readonly onDeleted?: () => void;
}

/** Корзина с подтверждением: убирает репозиторий из приложения, папку на диске не трогает */
export function DeleteProjectButton({
  project,
  size,
  className,
  onDeleted,
}: DeleteProjectButtonProps) {
  const remove = useDeleteProject();
  return (
    <Confirm
      trigger={
        <IconButton
          label={`Удалить ${project.name}`}
          size={size}
          className={className}
          disabled={remove.isPending}
        >
          <Trash2 className={size === "sm" ? "size-3.5" : "size-4"} />
        </IconButton>
      }
      title="Удалить репозиторий?"
      subject={project.name}
      description="Запись и связи с проектами Битрикс24 удалятся из приложения. Папка с кодом на диске не меняется."
      confirmLabel="Удалить"
      onConfirm={() => remove.mutate(project.id, { onSuccess: onDeleted })}
    />
  );
}
