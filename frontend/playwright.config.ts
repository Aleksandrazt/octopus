import { defineConfig, devices } from "@playwright/test";

const MOCK_PORT = 5190;
const OFFLINE_PORT = 5191;
const BUILT_PORT = 5192;
const BUILT_DIR = "node_modules/.cache/e2e-dist";
// На этом адресе заведомо никто не слушает: так проверяется работа без стенда
const UNREACHABLE_GATEWAY = "http://127.0.0.1:9";
const OFFLINE_SPEC = /offline\.spec\.ts/;
const BUILT_SPEC = /built\.spec\.ts/;
const OWN_SERVER_SPECS = [OFFLINE_SPEC, BUILT_SPEC];

const DESKTOP = { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } };

/** Команда dev-сервера Vite на своём порту рядом с уже запущенным у разработчика */
function devServer(script: string, port: number) {
  return `npm run ${script} -- --port ${port} --strictPort --host 127.0.0.1 --bypass-lock`;
}

/**
 * Сквозные тесты интерфейса в браузере.
 * Основные сценарии идут в режиме моков: ответы Gateway подменяет MSW, стенд не нужен.
 * Проект offline поднимает интерфейс без моков с недоступным Gateway,
 * проект built собирает интерфейс и открывает готовую статику.
 */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${MOCK_PORT}`,
    locale: "ru-RU",
    timezoneId: "UTC",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: DESKTOP, grepInvert: /@mobile/, testIgnore: OWN_SERVER_SPECS },
    {
      name: "mobile",
      use: { ...devices["Pixel 7"] },
      grep: /@mobile/,
      testIgnore: OWN_SERVER_SPECS,
    },
    {
      name: "offline",
      use: { ...DESKTOP, baseURL: `http://127.0.0.1:${OFFLINE_PORT}` },
      testMatch: OFFLINE_SPEC,
    },
    {
      name: "built",
      use: { ...DESKTOP, baseURL: `http://127.0.0.1:${BUILT_PORT}` },
      testMatch: BUILT_SPEC,
    },
  ],
  webServer: [
    {
      command: devServer("dev:mock", MOCK_PORT),
      url: `http://127.0.0.1:${MOCK_PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: devServer("dev", OFFLINE_PORT),
      url: `http://127.0.0.1:${OFFLINE_PORT}`,
      env: { GATEWAY_URL: UNREACHABLE_GATEWAY },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: `npx vite build --outDir ${BUILT_DIR} --emptyOutDir && npx vite preview --outDir ${BUILT_DIR} --port ${BUILT_PORT} --strictPort --host 127.0.0.1`,
      url: `http://127.0.0.1:${BUILT_PORT}`,
      env: { GATEWAY_URL: UNREACHABLE_GATEWAY },
      // Сборка всегда свежая: старая статика скрыла бы поломку
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
