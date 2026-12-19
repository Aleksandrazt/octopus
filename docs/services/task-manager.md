# Task Manager — диспетчер задач

Go-сервис, который читает задачи из Redis Streams и передаёт их свободному Execution Worker по
HTTP. Он решает, когда и где выполнить готовую работу, но не меняет бизнес-статусы сценариев:
ими владеет [Workflow](workflow.md).

## Место в стенде

| Параметр | Значение |
| --- | --- |
| Код | `services/task-manager` (Go 1.25), общий модуль `services/common_go` |
| Образ | `services/images/go/Dockerfile`: сборка в два этапа, непривилегированный пользователь |
| Сервис Compose | `task-manager`, порт 8080 внутри сети |
| Сети | `tasks`, `queue` |
| Тома | `secrets-task-manager` (пароль Redis, токен Worker) |
| Зависит от | `redis` (healthy), `execution-worker` (healthy) |
| API | Только `/health`, `/monitoring`, `/monitoring/log` |

## Как работает

1. Workflow атомарно добавляет команду в поток `tasks` и ставит `queued` в хеш `task:<id>`.
2. Task Manager читает поток через `XREADGROUP` в группе `managers`; для каждого адреса из
   `WORKER_URLS` работает отдельный потребитель `hostname/адрес`.
3. Ставит `running` и вызывает `POST {worker}/execute` с `Authorization: Bearer <worker_token>`.
4. После ответа одной транзакцией (`transition.lua`) записывает `succeeded` с результатом или
   `failed` с ошибкой и подтверждает сообщение. Переход применяется, только если сообщение всё ещё
   принадлежит этому потребителю.

Сообщение содержит JSON с полями `id` (UUID задачи), `type` (обработчик Worker) и `input`
(аргументы). Контракт генерируется из Python: `python -m services.common_go.task.generate`,
CI проверяет его ключом `--check`.

## Надёжность

- Ответ Worker проверяется: `succeeded` должен нести результат, `failed` — ошибку.
- Потерянное сообщение остаётся в группе и забирается повторно через `XAUTOCLAIM` не раньше чем
  через минуту и не раньше истечения бюджета Worker.
- После трёх неудачных доставок задача получает `failed` с ошибкой, сообщение подтверждается.
- Повреждённые сообщения без идентификатора уходят в поток `tasks:invalid`.
- Результат записывается с таймаутом 3 секунды даже при остановке; пауза между повторами — 1
  секунда. Обработчики Worker должны допускать повторное исполнение.
- HTTP-сервер останавливается плавно: ждёт активные запросы до 10 секунд, контейнеру отведено 15.

## Настройки

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `PORT` | 8080 | Порт HTTP |
| `HTTP_HOST` | все интерфейсы | `127.0.0.1` при запуске вне Docker |
| `REDIS_ADDR` | `redis:6379` | Адрес Redis |
| `REDIS_PASSWORD` / `REDIS_PASSWORD_FILE` | файл из тома | Пароль Redis |
| `WORKER_URLS` | `http://execution-worker:8000` | Адреса исполнителей через запятую |
| `WORKER_TOKEN` / `WORKER_TOKEN_FILE` | файл из тома | Токен вызова Worker |
| `DEVELOPMENT_LOOKUP_SECONDS`, `GIT_COMMAND_SECONDS`, `WORKER_RESPONSE_MARGIN_SECONDS` | 3, 20, 4 | Их сумма — таймаут вызова Worker |

## Тесты

`config_test.go`, `queue_test.go`; интеграционный `repository_integration_test.go` запускается с
адресом изолированного Redis в `REDIS_QUEUE_TEST_ADDR`.

```powershell
Push-Location services/task-manager
try { go test ./...; go vet ./... } finally { Pop-Location }
```
