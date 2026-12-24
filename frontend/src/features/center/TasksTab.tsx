import { Copy } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  Chip,
  CollapseAllButton,
  IconButton,
  InlineNotice,
  ProgressBar,
  SearchInput,
} from "@/components/ui";
import { copyText } from "@/lib/clipboard";
import { errorText } from "@/lib/errors";
import { useStoredFlag } from "@/lib/useStoredFlag";

import type { Roadmap, TaskKind } from "./api";
import { boardScope, useBoard } from "./board";
import { useExportMarkdown } from "./hooks";
import { countTasks, groupByArea, matches } from "./tasks";
import { useOpenAreas } from "./useOpenAreas";
import { AreaBranch } from "./AreaBranch";
import { KIND_VIEWS } from "./kindViews";
import { QuickAdd } from "./QuickAdd";

/** В новом проекте одна часть: она развёрнута сразу, чтобы было куда писать */
const PROJECT_OPEN_AREAS = ["general"];

interface TasksTabProps {
  readonly roadmap: Roadmap;
  readonly kind: TaskKind;
}

/**
 * Планы или баги по сервисам: дерево сервисов, сделанное скрыто, порядок внутри сервиса
 * задаёт важность. Сверху быстрая запись в любой сервис
 */
export function TasksTab({ roadmap, kind }: TasksTabProps) {
  const board = useBoard();
  const scope = boardScope(board, kind);
  const [query, setQuery] = useState("");
  const [showDone, toggleDone] = useStoredFlag(`center.${scope}.showDone`, false);
  const open = useOpenAreas(scope, board.projectId ? PROJECT_OPEN_AREAS : undefined);
  const groups = groupByArea(roadmap.areas, roadmap.tasks, kind);
  const counts = countTasks(groups.flatMap((group) => group.tasks));
  const searching = query.trim() !== "";
  const allAreas = roadmap.areas.map((area) => area.area);
  const allOpen = open.all(allAreas);
  const visible = groups
    .map((group) => ({
      ...group,
      shown: group.tasks.filter((task) => (showDone || !task.done) && matches(task, query)),
    }))
    .filter((group) => !searching || group.shown.length > 0);

  return (
    <div className="flex flex-col gap-4">
      <ProgressBar done={counts.done} total={counts.total} label={KIND_VIEWS[kind].doneLabel} />
      <QuickAdd kind={kind} areas={roadmap.areas} onAdded={open.expand} />
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          aria-label="Поиск"
          placeholder="Поиск"
          value={query}
          onValueChange={setQuery}
          clearable
          className="min-w-40 flex-1"
        />
        <Chip size="md" pressed={showDone} onClick={toggleDone} tone="success">
          Показать сделанное
        </Chip>
        <CollapseAllButton
          allOpen={allOpen}
          onCollapse={open.collapseAll}
          onExpand={() => open.expandAll(allAreas)}
        />
        <ExportButton />
      </div>
      {visible.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">Ничего не нашлось</p>
      ) : (
        <ul
          aria-label={board.words.areas}
          className="divide-y divide-line/60 overflow-hidden rounded-xl border border-line bg-panel shadow-sm shadow-black/20"
        >
          {visible.map((group) => (
            <AreaBranch
              key={group.area.area}
              group={group}
              shown={group.shown}
              kind={kind}
              areas={roadmap.areas}
              expanded={searching || open.has(group.area.area)}
              onToggle={() => open.toggle(group.area.area)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/** Копирует планы и баги в Markdown одним нажатием, без окна */
function ExportButton() {
  const exportMarkdown = useExportMarkdown();
  return (
    <IconButton
      label="Копировать в Markdown"
      disabled={exportMarkdown.isPending}
      onClick={() =>
        exportMarkdown.mutate(undefined, {
          onSuccess: async (markdown) => {
            try {
              await copyText(markdown);
              toast.success("Markdown скопирован");
            } catch (error) {
              toast.error(errorText(error, "Не удалось скопировать Markdown"));
            }
          },
        })
      }
    >
      <Copy className="size-4" />
    </IconButton>
  );
}

export function TasksError({ message }: { readonly message: string }) {
  return <InlineNotice title="Командный центр не отвечает">{message}</InlineNotice>;
}
