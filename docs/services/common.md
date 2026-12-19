# Общие библиотеки

Код, который используют несколько сервисов. Пакет `services/common` копируется в каждый
Python-образ, модуль `services/common_go` подключается к Go-сервисам при сборке.

## services/common (Python)

| Модуль | Что даёт |
| --- | --- |
| `config.py` | Адреса сервисов `service_urls` из `<СЕРВИС>_URL`, `secret_setting(NAME)` — значение переменной или файла из `NAME_FILE`, настройки Redis, `DEFAULT_FILES_DIR` |
| `constant/enums.py` | `Service` — имена сервисов (совпадают с `frontend/src/api/services.ts`), статусы задач, направление сортировки |
| `db/` | Движок и сессии, URL подключения из `DB_*` и `DB_PASSWORD_FILE`, миграции Alembic по схемам, unit of work, перевод нарушений ограничений базы в HTTP-ошибки, недоступной базы — в 503 с предупреждением (`handle_unavailable_database` подключён у всех сервисов с Postgres), ссылки на записи других сервисов |
| `crud.py`, `crud_routes.py`, `schemas/` | Типовой CRUD-репозиторий, курсорная пагинация и маршруты `POST`, `GET`, `bulk-delete`, `GET`/`PATCH {id}` |
| `health.py` | Маршрут `/health` с необязательной проверкой готовности (`503`, пока не готов) |
| `monitoring/` | Журнал последних 1000 запросов и событий `logging`, снимок памяти, процессора и времени ответа; маршруты `/monitoring` и `/monitoring/log`. Ответ 5xx — ошибка, кроме 503: временная недоступность пишется предупреждением |
| `secrets.py` | Чтение значений из Credentials по машинному ключу и запасной вариант из окружения (`credentials_or_env`); ответ Credentials 5xx считается недоступностью, и значение берётся из окружения |
| `service_client.py`, `errors.py`, `timeouts.py` | Внутренний HTTP-клиент, ошибки интеграций, бюджеты времени вызовов |
| `queue_contract.py`, `task_queue.py` | Контракт очереди (поток `tasks`, хеши `task:<id>`, типы задач `WorkerTask`) и атомарная постановка задачи скриптом Lua |
| `files.py`, `uploads.py`, `file_responses.py` | Хранение файлов на томе, приём загрузок, безопасная выдача файлов с `Range` |
| `achievements/` | Каталог ачивок раздела, запросы метрик (`count_rows`, `count_distinct`, `longest_streak`), подсчёт прогресса и общий маршрут `GET /achievements/progress` |
| `diary/`, `publications/` | Клиенты Diary и Publications с идемпотентной доставкой и сверкой ссылок на удалённые записи |
| `backup_format/` | Шифрование AES-256-GCM с ключом из пароля (scrypt), архив tar, ротация копий; общее для Backup и Exporter |
| `hashtags.py`, `post_html.py` | Разбор `#тегов`, перевод HTML поста в текст для дневника |
| `scheduling.py` | Периодические фоновые циклы и учёт их сбоев для `/health`; сбой, который длится меньше минуты (перезапуск Postgres или Redis), пишется предупреждением; более долгий — одной ошибкой с трассировкой, повторы той же серии — предупреждениями |

## services/common_go (Go)

| Пакет | Что даёт |
| --- | --- |
| `app` | Запуск сервиса с `/health` и мониторингом, чтение порта и секретов (`NAME` или `NAME_FILE`) |
| `health` | Обработчик `/health` |
| `httpserver` | HTTP-сервер с таймаутами, отменой через контекст и плавной остановкой |
| `monitoring` | Журнал и снимок нагрузки в том же формате, что у Python-сервисов |
| `scheduling` | Повтор действия с паузой |
| `task` | Контракт очереди, сгенерированный из `queue_contract.py` командой `python -m services.common_go.task.generate` |

## Тесты

`tests/test_task_queue.py`, `test_service_secrets.py`, `test_monitoring.py`, `test_database_unavailable.py`,
`test_file_responses.py`, `test_post_html.py`, `test_service_requirements.py`; Go — тесты в
`services/common_go`.
