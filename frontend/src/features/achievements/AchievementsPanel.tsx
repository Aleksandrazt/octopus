import { Lock, Trophy } from "lucide-react";

import { Card, EmptyState, InlineNotice, PageTitle, ProgressBar, Spinner } from "@/components/ui";
import { formatShortDay } from "@/lib/dates";

import type { Achievement } from "./api";
import { useAchievementBoard, useSyncOnOpen } from "./hooks";
import { achievementsWord, sectionTitle } from "./words";

/** Закрытые ачивки по разделам: сколько секретов ещё ждёт в каждом */
function secretsBySection(items: ReadonlyArray<Achievement>): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const { source } of items) {
    counts.set(source, (counts.get(source) ?? 0) + 1);
  }
  return [...counts].sort(([a], [b]) => sectionTitle(a).localeCompare(sectionTitle(b)));
}

function UnlockedCard({ achievement }: { readonly achievement: Achievement }) {
  return (
    <Card className="flex gap-3">
      <span aria-hidden className="text-3xl leading-none">
        {achievement.icon}
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="font-semibold text-ink">{achievement.title}</h3>
        <p className="text-sm text-muted">{achievement.description}</p>
        <p className="text-xs text-faint">
          {sectionTitle(achievement.source)}
          {achievement.unlockedOn ? ` · ${formatShortDay(achievement.unlockedOn)}` : null}
        </p>
      </div>
    </Card>
  );
}

function SecretSection({ source, count }: { readonly source: string; readonly count: number }) {
  return (
    <Card className="flex items-center gap-3">
      <Lock className="size-5 shrink-0 text-faint" />
      <p className="text-sm text-muted">
        <span className="font-medium text-ink">{sectionTitle(source)}</span>: ещё {count}{" "}
        {achievementsWord(count)} в секрете
      </p>
    </Card>
  );
}

/**
 * Содержимое вкладки «Ачивки» дневника. Ачивки собирает отдельный сервис: панель показывает
 * полученные целиком, а закрытые — только числом по разделам, чтобы они остались сюрпризом
 */
export function AchievementsPanel() {
  const { data, isPending, isError, error } = useAchievementBoard();
  const sync = useSyncOnOpen();
  const unlocked = data?.items.filter((item) => item.unlocked) ?? [];
  const secrets = secretsBySection(data?.items.filter((item) => !item.unlocked) ?? []);
  const unreachable = sync.data?.unreachable ?? [];

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 md:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle>Ачивки</PageTitle>
        {sync.isPending ? (
          <span className="flex items-center gap-2 text-sm text-muted">
            <Spinner label="Проверка разделов" />
            Проверяю разделы…
          </span>
        ) : null}
      </div>
      {isPending ? <p className="text-sm text-muted">Загрузка…</p> : null}
      {isError ? <InlineNotice>Не удалось загрузить ачивки: {error.message}</InlineNotice> : null}
      {unreachable.length ? (
        <InlineNotice tone="info">
          Не ответили: {unreachable.map(sectionTitle).join(", ")}. Их ачивки обновятся позже.
        </InlineNotice>
      ) : null}
      {data && data.total > 0 ? (
        <ProgressBar done={data.unlocked} total={data.total} label="Открыто" />
      ) : null}
      {data?.total === 0 ? (
        <EmptyState icon={Trophy}>
          Ачивки появятся, когда подключённые разделы расскажут о себе. Пользуйтесь приложением —
          награды найдут вас сами.
        </EmptyState>
      ) : null}
      {unlocked.length ? (
        <section aria-label="Полученные ачивки" className="grid gap-3 sm:grid-cols-2">
          {unlocked.map((achievement) => (
            <UnlockedCard key={achievement.id} achievement={achievement} />
          ))}
        </section>
      ) : null}
      {data && data.total > 0 && unlocked.length === 0 ? (
        <p className="text-sm text-muted">
          Пока ни одной ачивки. Какие они — секрет: просто пользуйтесь приложением.
        </p>
      ) : null}
      {secrets.length ? (
        <section aria-label="Секретные ачивки" className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-muted">Секреты</h2>
          {secrets.map(([source, count]) => (
            <SecretSection key={source} source={source} count={count} />
          ))}
        </section>
      ) : null}
    </div>
  );
}
