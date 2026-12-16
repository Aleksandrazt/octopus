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
      {
        path: "diary",
        lazy: async () => ({
          Component: (await import("@/features/diary/CalendarPage")).CalendarPage,
        }),
      },
      {
        path: "diary/day/:date",
        lazy: async () => ({ Component: (await import("@/features/diary/DayPage")).DayPage }),
      },
      {
        path: "diary/photos/:tag?",
        lazy: async () => ({
          Component: (await import("@/features/diary/TaggedPhotosPage")).TaggedPhotosPage,
        }),
      },
      {
        path: "diary/progress/:templateId?",
        lazy: async () => ({
          Component: (await import("@/features/diary/ProgressPage")).ProgressPage,
        }),
      },
      {
        path: "media/:tool?",
        lazy: async () => ({
          Component: (await import("@/features/media/MediaPage")).MediaPage,
        }),
      },
      {
        path: "tracker/:shelfId?",
        lazy: async () => ({
          Component: (await import("@/features/tracker/TrackerPage")).TrackerPage,
        }),
      },
      {
        path: "publications",
        lazy: async () => ({
          Component: (await import("@/features/publications/PublicationsPage")).PublicationsPage,
        }),
      },
      {
        path: "publications/:publicationId",
        lazy: async () => ({
          Component: (await import("@/features/publications/PublicationPage")).PublicationPage,
        }),
      },
      {
        path: "planner/:date?",
        lazy: async () => ({
          Component: (await import("@/features/planner/PlannerPage")).PlannerPage,
        }),
      },
      {
        path: "wishlist",
        lazy: async () => ({
          Component: (await import("@/features/wishlist/WishlistPage")).WishlistPage,
        }),
      },
      {
        path: "roadmap",
        lazy: async () => ({
          Component: (await import("@/features/roadmap/RoadmapPage")).RoadmapPage,
        }),
      },
      { path: ":sectionId", element: <SectionPlaceholder /> },
    ],
  },
];
