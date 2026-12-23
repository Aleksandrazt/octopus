import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createBrowserRouter, RouterProvider } from "react-router";
import { Toaster } from "sonner";

import { createQueryClient } from "@/api/queryClient";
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

/** Уведомления в светлой или тёмной схеме текущей темы */
function ThemedToaster() {
  const { theme } = useTheme();
  return (
    <Toaster
      theme={theme.colorScheme}
      position="bottom-right"
      richColors
      // На телефоне уведомление встаёт над нижней панелью, а не поверх неё
      mobileOffset={{ bottom: "calc(4.5rem + env(safe-area-inset-bottom))" }}
    />
  );
}

/** Провайдеры приложения; тесты подставляют сюда свой роутер, чистый кэш и дату */
export function AppProviders({ router, queryClient, themes, now }: AppProvidersProps) {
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
