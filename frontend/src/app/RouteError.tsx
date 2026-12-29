import { RotateCw, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useRouteError } from "react-router";

import { Button, StatePanel } from "@/components/ui";
import { errorText } from "@/lib/errors";

import { RouteFallback } from "./RouteFallback";
import { canReload, isChunkError, reloadBuild } from "./staleBuild";

/**
 * Раздел не открылся. Если стенд обновили при открытой вкладке, страница сама берёт новую
 * сборку; остальные ошибки и повторный сбой показываются с кнопкой обновления
 */
export function RouteError() {
  const error = useRouteError();
  // Решение принимается один раз: после отметки о перезагрузке canReload уже отвечает «нет»
  const [reloading] = useState(() => isChunkError(error) && canReload());

  useEffect(() => {
    if (reloading) reloadBuild();
  }, [reloading]);

  if (reloading) return <RouteFallback />;
  return (
    <StatePanel
      icon={TriangleAlert}
      title="Раздел не открылся"
      action={
        <Button variant="primary" onClick={() => reloadBuild()}>
          <RotateCw className="size-4" />
          Обновить страницу
        </Button>
      }
    >
      {isChunkError(error)
        ? "Файлы раздела не загрузились. Проверь, что стенд запущен, и обнови страницу."
        : errorText(error, "Неизвестная ошибка")}
    </StatePanel>
  );
}
