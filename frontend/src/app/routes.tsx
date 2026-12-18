import { Navigate, type RouteObject } from "react-router";

import { AppShell } from "@/components/layout/AppShell";
import { HomePage } from "@/pages/HomePage";

/** Маршруты приложения; новый раздел — ещё один маршрут с lazy */
export const routes: RouteObject[] = [
  {
    element: <AppShell />,
    children: [
      { index: true, element: <HomePage /> },
      // Витрина библиотеки компонентов: в меню её нет, открывается по адресу /kit
      {
        path: "kit",
        lazy: async () => ({ Component: (await import("@/pages/KitPage")).KitPage }),
      },
      {
        path: "credentials/:secretId?",
        // Каждый раздел грузится отдельным чанком, когда пользователь в него заходит
        lazy: async () => ({
          Component: (await import("@/features/credentials/CredentialsPage")).CredentialsPage,
        }),
      },
      { path: "development", element: <Navigate replace to="/development/tasks" /> },
      {
        path: "development/tasks/:taskId?",
        lazy: async () => ({
          Component: (await import("@/features/development/TasksPage")).TasksPage,
        }),
      },
      // Убранные «Запуски» ведут к задачам: оттуда текст копируется в Claude
      { path: "development/runs/*", element: <Navigate replace to="/development/tasks" /> },
      {
        path: "development/git/:projectId?",
        lazy: async () => ({
          Component: (await import("@/features/development/GitPage")).GitPage,
        }),
      },
      {
        path: "development/env/:projectId?",
        lazy: async () => ({
          Component: (await import("@/features/development/EnvPage")).EnvPage,
        }),
      },
      {
        path: "development/repos",
        lazy: async () => ({
          Component: (await import("@/features/development/ReposPage")).ReposPage,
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
        path: "museum",
        lazy: async () => ({
          Component: (await import("@/features/museum/CollectionPage")).CollectionPage,
        }),
      },
      {
        path: "museum/works/:workId",
        lazy: async () => ({
          Component: (await import("@/features/museum/WorkPage")).WorkPage,
        }),
      },
      {
        path: "museum/halls",
        lazy: async () => ({
          Component: (await import("@/features/museum/HallsPage")).HallsPage,
        }),
      },
      {
        path: "care",
        lazy: async () => ({
          Component: (await import("@/features/care/TodayPage")).TodayPage,
        }),
      },
      {
        path: "care/skin",
        lazy: async () => ({
          Component: (await import("@/features/care/SkinPage")).SkinPage,
        }),
      },
      {
        path: "care/medicines",
        lazy: async () => ({
          Component: (await import("@/features/care/MedicinesPage")).MedicinesPage,
        }),
      },
      {
        path: "care/recipes",
        lazy: async () => ({
          Component: (await import("@/features/care/RecipesPage")).RecipesPage,
        }),
      },
      {
        path: "care/recipes/:recipeId",
        lazy: async () => ({
          Component: (await import("@/features/care/RecipePage")).RecipePage,
        }),
      },
      {
        path: "museum/halls/:hallId",
        lazy: async () => ({
          Component: (await import("@/features/museum/HallPage")).HallPage,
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
        path: "notes",
        lazy: async () => ({
          Component: (await import("@/features/notes/NotesPage")).NotesPage,
        }),
      },
      {
        path: "wishlist",
        lazy: async () => ({
          Component: (await import("@/features/wishlist/WishlistPage")).WishlistPage,
        }),
      },
      {
        path: "telegram",
        lazy: async () => ({
          Component: (await import("@/features/telegram/TelegramPage")).TelegramPage,
        }),
      },
      {
        path: "roadmap",
        lazy: async () => ({
          Component: (await import("@/features/roadmap/RoadmapPage")).RoadmapPage,
        }),
      },
      {
        path: "exporter",
        lazy: async () => ({
          Component: (await import("@/features/exporter/ExporterPage")).ExporterPage,
        }),
      },
      // Неизвестный раздел, в том числе убранный «Сценарии», возвращает в меню
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
];
