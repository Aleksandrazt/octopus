import type { RouteObject } from "react-router";

import { AppShell } from "@/components/layout/AppShell";
import { HomePage } from "@/pages/HomePage";
import { SectionPlaceholder } from "@/pages/SectionPlaceholder";

/** Маршруты приложения; новый раздел — ещё один маршрут с lazy */
export const routes: RouteObject[] = [
  {
    element: <AppShell />,
    children: [
      { index: true, element: <HomePage /> },
      {
        path: "credentials/:secretId?",
        // Каждый раздел грузится отдельным чанком, когда пользователь в него заходит
        lazy: async () => ({
          Component: (await import("@/features/credentials/CredentialsPage")).CredentialsPage,
        }),
      },
      { path: ":sectionId", element: <SectionPlaceholder /> },
    ],
  },
];
