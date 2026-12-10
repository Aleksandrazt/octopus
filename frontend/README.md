# Web UI

React 19, TypeScript, Vite. Все запросы идут в Gateway через одну точку входа `src/api`.

## Запуск

```powershell
Set-Location frontend
npm install
```

С поддельным API (бэкенд не нужен, данные живут в памяти вкладки):

```powershell
npm run dev:mock
```

С настоящим Gateway (стенд поднят через `docker compose up -d --wait`):

```powershell
npm run dev
```

Проверки перед PR:

```powershell
npm run lint
npm test
npm run build
```

## Связь с Gateway

Gateway не отдаёт CORS-заголовки, поэтому браузер обращается к `/api/*`, а Vite
проксирует запрос в Gateway без префикса: `/api/credentials` → `http://127.0.0.1:8000/credentials`.
Прокси работает и в `npm run dev`, и в `npm run preview`.

| Переменная | Где | Значение по умолчанию | Зачем |
| --- | --- | --- | --- |
| `GATEWAY_URL` | окружение или `frontend/.env.local` | `http://127.0.0.1:8000` | Куда прокси Vite отправляет `/api` |
| `VITE_API_BASE_URL` | то же | `/api` | Адрес API для браузера, если Gateway доступен напрямую |

Слой `src/api`:

| Файл | Что делает |
| --- | --- |
| `http.ts` | `HttpClient`: адрес и параметры, JSON, отмена через `AbortSignal`, проверка ответа схемой zod. Ошибки приходят как `HttpError` (код и текст `detail` от FastAPI) или `GatewayUnavailableError` |
| `gateway.ts` | Единый экземпляр клиента `gateway` и служебный `GatewayApi` (`/check_all_services`) |
| `common.ts` | Общие ответы сервисов: `CreatedRecord`, `DeletedRecords`, `OperationStatus`, страница с курсором |
| `queryClient.ts` | Настройки TanStack Query: повтор только сетевых ошибок и 5xx |
| `useServicesHealth.ts` | Опрос доступности Gateway и сервисов раз в 30 секунд |
| `services.ts` | Имена сервисов, совпадают с `Service` в `services/common/constant/enums.py` |

Внизу боковой панели видно состояние Gateway, а карточки меню помечаются «нет связи»,
если не отвечает сервис раздела.

## Как подключить новый раздел

1. В `src/features/<раздел>/api.ts` описать схемы ответов zod и класс клиента, который
   получает `HttpClient` в конструкторе. Экземпляр создать от общего `gateway`.
   Общие ответы взять из `src/api/common.ts`.
2. Рядом — хуки TanStack Query и компоненты раздела.
3. В `src/app/sections.ts` указать сервисы раздела и `ready: true`, в `src/app/routes.tsx`
   добавить маршрут с `lazy`.
4. Обработчики MSW положить в `src/mocks/<раздел>.ts` и добавить в `src/mocks/handlers.ts`.
   Их же используют тесты.

## Тесты

Vitest, Testing Library и MSW. Тесты рендерят приложение целиком через `renderApp(path)`
и обращаются к тем же поддельным обработчикам, что режим `mock`. Хранилище записей
сбрасывается после каждого теста, запрос без обработчика роняет тест.

## Устройство

| Папка | Что лежит |
| --- | --- |
| `src/api` | Связь с Gateway |
| `src/app` | Провайдеры, маршруты, реестр разделов |
| `src/components` | Оболочка с боковой панелью и общие элементы интерфейса |
| `src/features/<раздел>` | Раздел целиком: клиент API, хуки, страницы и формы |
| `src/lib` | Утилиты без привязки к API |
| `src/mocks` | Поддельный API для режима `mock` и тестов |
| `src/test` | Настройка тестов |
