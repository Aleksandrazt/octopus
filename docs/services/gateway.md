# Gateway — общая точка входа

Единая точка входа HTTP для Web UI и ручных запросов: передаёт разрешённые маршруты в сервисы,
проверяет хост и источник запроса, собирает здоровье и журналы сервисов.

## Место в стенде

| Параметр | Значение |
| --- | --- |
| Код | `services/gateway` |
| Сервис Compose | `gateway`, `127.0.0.1:8000` на хосте |
| Сети | `frontend`, `apps`, `secrets-access`, `tasks`, `gateway-outside` |
| Тома | `secrets-gateway` (токен Credentials) |
| Данные | Нет |
| Вызывают | Web UI (`web`), ручные запросы с этого компьютера |
| Вызывает | Все сервисы по `<СЕРВИС>_URL` |

## Маршрутизация

- Маршруты каждого сервиса описаны таблицей `Route` в модуле `services/gateway/tables/<сервис>.py`.
  `routes.py` подключает все модули пакета сам, поэтому новый сервис в Gateway — это новый модуль
  таблицы и переменная `<СЕРВИС>_URL` в `services/gateway/.env.example`.
- `Route` задаёт путь (одинаковый в Gateway и сервисе), методы, код ответа, таймаут, потоковую
  передачу и предел тела. `crud_routes(prefix)` описывает типовой набор: `GET`, `POST {prefix}`,
  `POST {prefix}/bulk-delete`, `GET`, `PATCH {prefix}/{id}`.
- Ответ сервиса передаётся с тем же статусом и телом. Сбой соединения — `503`, таймаут — `504`,
  сервис без адреса — `503`. Пустой сегмент пути, `.` или `..` — `404`.
- Обычный запрос буферизуется (`GATEWAY_MAX_BODY_BYTES`, 25 МиБ). Загрузки и файлы идут потоком
  со своими пределами: видео дневника 520 МиБ, медиа трекера 101 ГиБ, архивы переноса 100 ГиБ; в
  обе стороны проходят `Range`, `Content-Range`, `ETag` и `Content-Disposition`.
- Заголовок `Authorization` браузера в сервисы не передаётся. В Credentials Gateway ходит со
  своим токеном; внутренние маршруты `/internal/*` наружу не открыты.

| Модуль таблицы | Префиксы |
| --- | --- |
| `care.py` | `/care/...` |
| `credentials.py` | `/credentials`, `/credentials/env-sets`, экспорт и импорт |
| `development.py` | `/projects`, `/bitrix/...`, `/task-marks`, `/task-days` |
| `diary.py` | `/diary/...` |
| `exporter.py` | `/exporter/...` |
| `museum.py` | `/museum/...` |
| `moodboards.py` | `/moodboards/...` |
| `notes.py` | `/notes/...` |
| `planner.py` | `/planner/...` |
| `publications.py` | `/publications/...` |
| `roadmap.py` | `/roadmap/...` |
| `telegram.py` | `/telegram/...` |
| `tracker.py` | `/tracker/...` |
| `wishlist.py` | `/wishlist/...` |
| `workflow.py` | `/tasks/{id}`, `/runs/{id}`, `/runs/{id}/decision`; страница `/workflow/runs/{id}` |

У Execution Worker и Task Manager таблицы нет: их адреса нужны только для здоровья и мониторинга.

## Безопасность

- `TrustedHostMiddleware` принимает только хосты из `GATEWAY_ALLOWED_HOSTS` (по умолчанию
  `localhost`, `127.0.0.1`, `gateway`), иначе `400`. Это защита от DNS rebinding.
- Запросы `POST`, `PUT`, `PATCH`, `DELETE` с `Sec-Fetch-Site: cross-site` или с `Origin` чужого
  хоста получают `403`. Запросы без `Origin` (`curl`, `Invoke-RestMethod`, сервисы) проходят.
- Каждый ответ получает `X-Content-Type-Options: nosniff`; `Cache-Control: no-store` от
  Credentials передаётся дальше.
- Документация API `/docs`, `/redoc` и `/openapi.json` выключена, пока не задан `GATEWAY_DOCS=1`.

## Здоровье и мониторинг

| Метод и путь | Результат |
| --- | --- |
| `GET /health` | `{"status":"ok","service":"gateway"}` |
| `GET /check_all_services` | `{gateway: ..., <сервис>: {status, error?}}` по всем сервисам `Service`: `ok` или `error` у сервисов с адресом, `disabled` у сервисов без адреса (отключены на стенде, Gateway их не опрашивает); при сбое зависимости ответ всё равно `200` |
| `GET /monitoring/services` | Снимки нагрузки Gateway и всех сервисов; недоступный приходит с `error` |
| `GET /monitoring/services/{service}/log` | Журнал сервиса с отбором `kind`, `level`, `query`, `limit`; `gateway` — журнал самого Gateway |

Gateway сверяет имя в ответе `/health` с запрошенным сервисом: ответ Diary не подтвердит
работоспособность Development. PostgreSQL и Redis в сводку не входят. По отметке `disabled`
Web UI убирает разделы и вкладки отключённых сервисов, а `error` показывает как «нет связи».

```powershell
Invoke-RestMethod http://127.0.0.1:8000/check_all_services | ConvertTo-Json -Depth 10
```

## Настройки

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `<СЕРВИС>_URL` | адреса из `.env.example` | Адреса сервисов; пусто — раздел не подключён |
| `GATEWAY_ALLOWED_HOSTS` | `localhost,127.0.0.1,gateway` | Разрешённые имена хоста, например IP для Vite с другого устройства |
| `GATEWAY_MAX_BODY_BYTES` | 26214400 | Предел обычного тела запроса |
| `GATEWAY_DOCS` | выключено | `1` включает `/docs` |
| `CREDENTIALS_TOKEN_FILE` | файл из тома | Токен Gateway в Credentials |

## Тесты

`tests/test_gateway_health.py`, `test_gateway_security.py`, `test_gateway_personal.py`,
`test_monitoring.py`, `test_python_health.py`.
