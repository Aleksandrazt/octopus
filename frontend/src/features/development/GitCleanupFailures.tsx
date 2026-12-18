import { InlineNotice } from "@/components/ui";

import type { CleanupReport } from "./gitHooks";

/** Отказы удаления, собранные по причине: общая причина показывается один раз */
export function CleanupFailures({
  failed,
  noun,
}: {
  readonly failed: CleanupReport["failed"];
  /** Что удалялось, в родительном падеже: «веток», «записей stash» */
  readonly noun: string;
}) {
  const byReason = new Map<string, CleanupReport["failed"][number][]>();
  for (const item of failed)
    byReason.set(item.reason, [...(byReason.get(item.reason) ?? []), item]);
  return (
    <div className="space-y-2">
      {[...byReason].map(([reason, items]) => (
        <InlineNotice key={reason} title={`Не удалено ${noun}: ${items.length}`}>
          <p>{reason}</p>
          <p className="mt-1 font-mono text-xs text-muted">
            {items.map((item) => item.name).join(", ")}
          </p>
        </InlineNotice>
      ))}
    </div>
  );
}
