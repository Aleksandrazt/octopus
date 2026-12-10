import { defineConfig, devices } from "@playwright/test";

const MOCK_PORT = 5190;
const OFFLINE_PORT = 5191;
// На этом адресе заведомо никто не слушает: так проверяется работа без стенда
const UNREACHABLE_GATEWAY = "http://127.0.0.1:9";
const OFFLINE_SPEC = /offline\.spec\.ts/;

const DESKTOP = { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } };

/** Команда dev-сервера Vite на своём порту рядом с уже запущенным у разработчика */
function devServer(script: string, port: number) {
  return `npm run ${script} -- --port ${port} --strictPort --host 127.0.0.1 --bypass-lock`;
}

/**
 * Сквозные тесты интерфейса в браузере.
 * Основные сценарии идут в режиме моков: ответы Gateway подменяет MSW, стенд не нужен.
 * Проект offline поднимает интерфейс без моков с недоступным Gateway.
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
    { name: "desktop", use: DESKTOP, grepInvert: /@mobile/, testIgnore: OFFLINE_SPEC },
    { name: "mobile", use: { ...devices["Pixel 7"] }, grep: /@mobile/, testIgnore: OFFLINE_SPEC },
    {
      name: "offline",
      use: { ...DESKTOP, baseURL: `http://127.0.0.1:${OFFLINE_PORT}` },
      testMatch: OFFLINE_SPEC,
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
  ],
});
