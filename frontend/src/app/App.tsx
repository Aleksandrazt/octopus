import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createBrowserRouter, RouterProvider } from "react-router";
import { Toaster } from "sonner";

import { createQueryClient } from "@/api/queryClient";

import { routes } from "./routes";

type Router = Parameters<typeof RouterProvider>[0]["router"];

interface AppProvidersProps {
  readonly router: Router;
  readonly queryClient: QueryClient;
}

/** Провайдеры приложения; тесты подставляют сюда свой роутер и чистый кэш */
export function AppProviders({ router, queryClient }: AppProvidersProps) {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <Toaster theme="dark" position="bottom-right" richColors />
    </QueryClientProvider>
  );
}

const router = createBrowserRouter(routes);
const queryClient = createQueryClient();

export function App() {
  return <AppProviders router={router} queryClient={queryClient} />;
}
