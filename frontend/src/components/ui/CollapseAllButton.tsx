import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";

import { IconButton } from "./Button";

/** Кнопка «Свернуть всё» и «Развернуть всё» для списка сворачиваемых блоков */
export function CollapseAllButton({
  allOpen,
  onCollapse,
  onExpand,
  subject = "всё",
}: {
  readonly allOpen: boolean;
  readonly onCollapse: () => void;
  readonly onExpand: () => void;
  /** Что сворачивается, если таких кнопок на странице несколько */
  readonly subject?: string;
}) {
  const Icon = allOpen ? ChevronsDownUp : ChevronsUpDown;
  return (
    <IconButton
      label={`${allOpen ? "Свернуть" : "Развернуть"} ${subject}`}
      onClick={allOpen ? onCollapse : onExpand}
    >
      <Icon className="size-4" />
    </IconButton>
  );
}
