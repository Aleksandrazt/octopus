/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Адрес Gateway для браузера; по умолчанию /api через прокси Vite */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
