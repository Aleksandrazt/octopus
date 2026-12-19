import { Spinner } from "@/components/ui";

/**
 * Заглушка на время первой загрузки чанка раздела: роутер показывает её вместо пустого
 * экрана и без неё предупреждает в консоли об отсутствии HydrateFallback
 */
export function RouteFallback() {
  return (
    <div className="flex h-full items-center justify-center">
      <Spinner label="Загрузка раздела" className="size-6" />
    </div>
  );
}
