import { readdirSync } from "node:fs";

import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import { defineConfig, globalIgnores } from "eslint/config";
import type { Linter } from "eslint";
import globals from "globals";
import tseslint from "typescript-eslint";

/** Разделы приложения: каждая папка src/features — отдельная деталь конструктора */
const FEATURES = readdirSync(new URL("./src/features", import.meta.url), {
  withFileTypes: true,
})
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

const OTHER_FEATURE_MESSAGE =
  "Разделы не импортируют друг друга: общий код — в src/lib, src/components или src/api, " +
  "встраивание в чужой раздел — через слот в src/app/extensions.ts";

/** Раздел видит только свои модули и общие слои; так его можно убрать, не ломая другие */
const featureBoundaries = FEATURES.map((feature): Linter.Config => ({
  files: [`src/features/${feature}/**/*.{ts,tsx}`],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          {
            group: ["@/features/*", `!@/features/${feature}`, `!@/features/${feature}/**`],
            message: OTHER_FEATURE_MESSAGE,
          },
        ],
      },
    ],
  },
}));

export default defineConfig([
  globalIgnores([
    "dist",
    "coverage",
    "playwright-report",
    "test-results",
    "public/mockServiceWorker.js",
  ]),
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.strict,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: { globals: globals.browser },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "no-nested-ternary": "error",
    },
  },
  ...featureBoundaries,
  {
    // Нижние слои не знают о верхних: ни о сборке приложения, ни о разделах
    files: ["src/components/**/*.{ts,tsx}", "src/lib/**/*.{ts,tsx}", "src/api/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/app", "@/app/*", "@/features/*", "@/pages/*"],
              message:
                "src/components, src/lib и src/api не зависят от src/app, разделов и страниц",
            },
          ],
        },
      ],
    },
  },
  {
    // Библиотека тем — отдельный слой: её используют компоненты и оболочка, а она сама
    // не знает ни о них, ни о связи с Gateway
    files: ["src/theme/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/app", "@/app/*", "@/features/*", "@/pages/*", "@/components/*", "@/api/*"],
              message: "src/theme не зависит от приложения, разделов, компонентов и API",
            },
          ],
        },
      ],
    },
  },
]);
