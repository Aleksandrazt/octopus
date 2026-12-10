import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type ProxyOptions } from "vite";

const DEFAULT_GATEWAY_URL = "http://127.0.0.1:8000";
const API_PREFIX = "/api";

// Gateway не отдаёт CORS-заголовки, поэтому браузер ходит в него через прокси Vite:
// /api/credentials → GATEWAY_URL/credentials. Адрес меняется переменной GATEWAY_URL.
function gatewayProxy(gatewayUrl: string): Record<string, ProxyOptions> {
  return {
    [API_PREFIX]: {
      target: gatewayUrl,
      rewrite: (path) => path.slice(API_PREFIX.length),
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const proxy = gatewayProxy(env.GATEWAY_URL || DEFAULT_GATEWAY_URL);
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    server: { proxy },
    preview: { proxy },
  };
});
