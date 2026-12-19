import { format } from "date-fns";
import { ru } from "date-fns/locale/ru";
import { Copy, FileCode2, Pencil, Trash2, Upload } from "lucide-react";

import { Button, Confirm, IconButton } from "@/components/ui";

import type { EnvSet } from "./envApi";
import { useApplyEnv, useDeleteEnvSet } from "./envHooks";

/** Сколько имён переменных показывать в карточке до «ещё N» */
const VISIBLE_KEYS = 12;

interface EnvSetCardProps {
  readonly set: EnvSet;
  readonly projectId: string;
  readonly onEdit: () => void;
  readonly onCopy: () => void;
}

export function EnvSetCard({ set, projectId, onEdit, onCopy }: EnvSetCardProps) {
  const apply = useApplyEnv(projectId);
  const remove = useDeleteEnvSet();
  const hidden = set.keys.length - VISIBLE_KEYS;

  return (
    <article
      aria-label={set.name}
      className="flex flex-col gap-2 rounded-lg border border-line bg-panel p-4"
    >
      <div className="flex flex-wrap items-start gap-2">
        <FileCode2 className="mt-0.5 size-4 shrink-0 text-emerald-300" />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-medium">{set.name}</h2>
          <p className="text-xs text-muted">
            <span className="font-mono">{set.target}</span> · переменных {set.keys.length} · изменён{" "}
            {format(set.updatedAt, "d MMM yyyy, HH:mm", { locale: ru })}
          </p>
        </div>
        <Confirm
          trigger={
            <Button variant="primary" disabled={apply.isPending}>
              <Upload className="size-4" />
              {apply.isPending ? "Подставляю…" : "Подставить"}
            </Button>
          }
          title="Подставить набор?"
          subject={set.name}
          description={`Файл ${set.target} в репозитории будет перезаписан этим набором. Если текущий файл нужен, сначала запомни его отдельным набором.`}
          confirmLabel="Перезаписать"
          onConfirm={() => apply.mutate({ id: set.id, target: set.target })}
        />
        <IconButton label={`Изменить ${set.name}`} onClick={onEdit}>
          <Pencil className="size-4" />
        </IconButton>
        <IconButton label={`Копировать ${set.name} в другой проект`} onClick={onCopy}>
          <Copy className="size-4" />
        </IconButton>
        <Confirm
          trigger={
            <IconButton label={`Удалить ${set.name}`}>
              <Trash2 className="size-4" />
            </IconButton>
          }
          title="Удалить набор?"
          subject={set.name}
          description="Значения удалятся из хранилища. Файл в репозитории не меняется."
          confirmLabel="Удалить"
          onConfirm={() => remove.mutate(set.id)}
        />
      </div>
      <p className="flex flex-wrap gap-1">
        {set.keys.slice(0, VISIBLE_KEYS).map((key) => (
          <span key={key} className="rounded bg-raised px-1.5 py-0.5 font-mono text-xs text-muted">
            {key}
          </span>
        ))}
        {hidden > 0 ? <span className="text-xs text-faint">и ещё {hidden}</span> : null}
      </p>
    </article>
  );
}
