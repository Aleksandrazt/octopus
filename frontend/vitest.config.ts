import { defineConfig, mergeConfig } from "vitest/config";

import viteConfig from "./vite.config.ts";

export default defineConfig((env) =>
  mergeConfig(viteConfig(env), {
    test: {
      environment: "jsdom",
      setupFiles: ["./src/test/setup.ts"],
      // Сквозные тесты Playwright запускаются отдельно: npm run test:e2e
      include: ["src/**/*.test.{ts,tsx}"],
      // Ответы и даты не зависят от часового пояса машины
      env: { TZ: "UTC" },
      coverage: {
        provider: "v8",
        include: ["src/**/*.{ts,tsx}"],
        exclude: [
          "src/**/*.test.{ts,tsx}",
          "src/test/**",
          "src/mocks/**",
          "src/main.tsx",
          "src/vite-env.d.ts",
        ],
        reporter: ["text", "html", "lcov"],
        reportsDirectory: "coverage",
        // Порог не даёт покрытию незаметно проседать; поднимай его вместе с новыми тестами
        thresholds: { lines: 95, functions: 95, statements: 95, branches: 90 },
      },
    },
  }),
);
