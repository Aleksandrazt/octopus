import { Navigate, type RouteObject } from "react-router";

import type { ServiceName } from "@/api/services";

import { HomePage } from "@/pages/HomePage";
import { NotFoundPage } from "@/pages/NotFoundPage";

import { AppShell } from "./AppShell";
import { MovedToTab } from "./MovedToTab";
import { RequireServices } from "./RequireServices";
import { RouteError } from "./RouteError";
import { RouteFallback } from "./RouteFallback";
// Встраивания между разделами регистрируются вместе с маршрутами: их видят и приложение, и тесты
import "./extensions";

/**
 * Маршруты, которые открываются, только пока подключены сервисы: без них страница
 * объясняет, что раздел не установлен
 */
function requires(services: ReadonlyArray<ServiceName>, children: RouteObject[]): RouteObject {
  return {
    element: <RequireServices services={services} />,
    // Сбой раздела виден на его месте, меню остаётся рабочим
    errorElement: <RouteError />,
    children,
  };
}

/** Маршруты приложения; новый раздел — ещё один маршрут с lazy под requires своих сервисов */
export const routes: RouteObject[] = [
  {
    element: <AppShell />,
    // Пока при первом открытии грузится чанк раздела, видна заглушка, а не пустой экран
    hydrateFallbackElement: <RouteFallback />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <HomePage /> },
      // Витрина библиотеки компонентов: в меню её нет, открывается по адресу /kit
      {
        path: "kit",
        lazy: async () => ({ Component: (await import("@/pages/KitPage")).KitPage }),
      },
      requires(
        ["credentials"],
        [
          {
            path: "credentials/:secretId?",
            // Каждый раздел грузится отдельным чанком, когда пользователь в него заходит
            lazy: async () => ({
              Component: (await import("@/features/credentials/CredentialsPage")).CredentialsPage,
            }),
          },
        ],
      ),
      requires(
        ["development"],
        [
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
            path: "development/plan/:date?",
            lazy: async () => ({
              Component: (await import("@/features/development/PlanPage")).PlanPage,
            }),
          },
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
        ],
      ),
      requires(
        ["roadmap"],
        [
          {
            path: "projects",
            lazy: async () => ({
              Component: (await import("@/features/center/ProjectsPage")).ProjectsPage,
            }),
          },
          {
            path: "projects/:projectId/:tab?",
            lazy: async () => ({
              Component: (await import("@/features/center/ProjectPage")).ProjectPage,
            }),
          },
        ],
      ),
      requires(
        ["diary"],
        [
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
        ],
      ),
      requires(
        ["diary", "achievements"],
        [
          {
            path: "diary/achievements",
            lazy: async () => ({
              Component: (await import("@/features/diary/AchievementsTab")).AchievementsTab,
            }),
          },
        ],
      ),
      requires(
        ["diary", "moodboards"],
        [
          {
            path: "diary/moodboards/:folderId?",
            lazy: async () => ({
              Component: (await import("@/features/diary/MoodboardsTab")).MoodboardsTab,
            }),
          },
        ],
      ),
      requires(
        ["museum"],
        [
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
            path: "museum/halls/:hallId",
            lazy: async () => ({
              Component: (await import("@/features/museum/HallPage")).HallPage,
            }),
          },
        ],
      ),
      requires(
        ["moodboards"],
        [
          {
            element: <MovedToTab service="diary" base="/diary" />,
            children: [
              {
                path: "moodboards/:folderId?",
                lazy: async () => ({
                  Component: (await import("@/features/moodboards/MoodboardsPage")).MoodboardsPage,
                }),
              },
            ],
          },
        ],
      ),
      requires(
        ["care"],
        [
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
            path: "care/prescriptions",
            lazy: async () => ({
              Component: (await import("@/features/care/PrescriptionsPage")).PrescriptionsPage,
            }),
          },
          {
            path: "care/prescriptions/:prescriptionId",
            lazy: async () => ({
              Component: (await import("@/features/care/PrescriptionPage")).PrescriptionPage,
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
        ],
      ),
      {
        path: "media/:tool?",
        errorElement: <RouteError />,
        lazy: async () => ({
          Component: (await import("@/features/media/MediaPage")).MediaPage,
        }),
      },
      requires(
        ["tracker"],
        [
          {
            path: "tracker/:shelfId?",
            lazy: async () => ({
              Component: (await import("@/features/tracker/TrackerPage")).TrackerPage,
            }),
          },
        ],
      ),
      requires(
        ["publications"],
        [
          {
            path: "publications",
            lazy: async () => ({
              Component: (await import("@/features/publications/PublicationsPage"))
                .PublicationsPage,
            }),
          },
          {
            path: "publications/:publicationId",
            lazy: async () => ({
              Component: (await import("@/features/publications/PublicationPage")).PublicationPage,
            }),
          },
        ],
      ),
      requires(
        ["planner"],
        [
          {
            path: "planner/:date?",
            lazy: async () => ({
              Component: (await import("@/features/planner/PlannerPage")).PlannerPage,
            }),
          },
        ],
      ),
      requires(
        ["notes"],
        [
          {
            path: "notes",
            lazy: async () => ({
              Component: (await import("@/features/notes/NotesPage")).NotesPage,
            }),
          },
        ],
      ),
      requires(
        ["wishlist"],
        [
          {
            path: "wishlist",
            lazy: async () => ({
              Component: (await import("@/features/wishlist/WishlistPage")).WishlistPage,
            }),
          },
        ],
      ),
      {
        path: "center/:tab?",
        errorElement: <RouteError />,
        lazy: async () => ({
          Component: (await import("@/features/center/CenterPage")).CenterPage,
        }),
      },
      // Прежние разделы теперь вкладки командного центра
      { path: "roadmap", element: <Navigate replace to="/center/plans" /> },
      { path: "telegram", element: <Navigate replace to="/center/logs?service=telegram" /> },
      { path: "exporter", element: <Navigate replace to="/center/transfer" /> },
      // Убранный раздел «Сценарии» возвращает в меню
      { path: "workflow/*", element: <Navigate to="/" replace /> },
      // Неизвестный адрес: страница «не найдено» со ссылкой на главную
      { path: "*", element: <NotFoundPage /> },
    ],
  },
];
