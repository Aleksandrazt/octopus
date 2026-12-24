import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createBrowserRouter, RouterProvider } from "react-router";
import { Toaster } from "sonner";

import { createQueryClient } from "@/api/queryClient";
import { PHONE_QUERY, useMediaQuery } from "@/lib/useMediaQuery";
import { useSelectMenuEscape } from "@/lib/useSelectMenuEscape";
import { createThemeRegistry, ThemeProvider, type ThemeRegistry, useTheme } from "@/theme";

import { routes } from "./routes";

type Router = Parameters<typeof RouterProvider>[0]["router"];

interface AppProvidersProps {
  readonly router: Router;
  readonly queryClient: QueryClient;
  readonly themes: ThemeRegistry;
  /** Дата для темы по умолчанию, пока тема не выбрана; тесты задают свою */
  readonly now?: Date;
}

/** Уведомление встаёт над нижней панелью телефона, а не поверх неё */
const ABOVE_TAB_BAR = { bottom: "calc(4.5rem + env(safe-area-inset-bottom))" };

/** Уведомления в светлой или тёмной схеме текущей темы */
function ThemedToaster() {
  const { theme } = useTheme();
  const isPhone = useMediaQuery(PHONE_QUERY);
  return (
    <Toaster
      theme={theme.colorScheme}
      position="bottom-right"
      richColors
      // mobileOffset действует только до 600 px, а нижняя панель видна и в окне пошире
      offset={isPhone ? ABOVE_TAB_BAR : undefined}
      mobileOffset={ABOVE_TAB_BAR}
    />
  );
}

/** Провайдеры приложения; тесты подставляют сюда свой роутер, чистый кэш и дату */
export function AppProviders({ router, queryClient, themes, now }: AppProvidersProps) {
  useSelectMenuEscape();
  return (
    <ThemeProvider registry={themes} now={now}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
        <ThemedToaster />
      </QueryClientProvider>
    </ThemeProvider>
  );
}

const router = createBrowserRouter(routes);
const queryClient = createQueryClient();
const themes = createThemeRegistry();

export function App() {
  return <AppProviders router={router} queryClient={queryClient} themes={themes} />;
}
