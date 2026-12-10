import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";

import { createQueryClient } from "@/api/queryClient";
import { AppProviders } from "@/app/App";
import { routes } from "@/app/routes";

/** Рендерит приложение целиком с адреса path на чистом кэше запросов */
export function renderApp(path: string) {
  const user = userEvent.setup();
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(<AppProviders router={router} queryClient={createQueryClient()} />);
  return { ...view, user, router };
}
