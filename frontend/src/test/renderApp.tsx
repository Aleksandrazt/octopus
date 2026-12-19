import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";

import { createQueryClient } from "@/api/queryClient";
import { AppProviders } from "@/app/App";
import { routes } from "@/app/routes";
import { createThemeRegistry } from "@/theme";

/** Дата вне сезонных тем: тесты не зависят от того, в какой день их запускают */
const OFF_SEASON_DAY = new Date(2026, 5, 15);

interface RenderAppOptions {
  /** Дата для темы по умолчанию */
  readonly now?: Date;
}

/** Рендерит приложение целиком с адреса path на чистом кэше запросов */
export function renderApp(path: string, { now = OFF_SEASON_DAY }: RenderAppOptions = {}) {
  const user = userEvent.setup();
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(
    <AppProviders
      router={router}
      queryClient={createQueryClient()}
      themes={createThemeRegistry()}
      now={now}
    />,
  );
  return { ...view, user, router };
}
