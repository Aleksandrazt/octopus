# Development — разработка

Реестр локальных репозиториев (проектов) и их связь с проектами Битрикс24, просмотр задач
Битрикс24 только для чтения и своя очередь задач. Git-операции выполняет не Development, а
[Execution Worker](execution-worker.md) через очередь задач. Раздел Web UI «Разработка».

## Место в стенде

| Параметр | Значение |
| --- | --- |
| Код | `services/development` |
| Сервис Compose | `development`, порт 8000 внутри сети |
| Сети | `apps`, `secrets-access`, `tasks`, `database`, `development-outside` (выход в Битрикс24) |
| Тома | `secrets-development` (пароль роли, токен Credentials) |
| Данные | Схема `development`: `projects`, `project_bitrix_groups`, `task_marks`, `task_days` |
| Вызывают | Gateway, Execution Worker (`GET /projects/{id}`) |
| Вызывает | Credentials (`bitrix.webhook_url`), REST Битрикс24 |

## API

### Проекты

| Метод и путь | Результат |
| --- | --- |
| `POST /projects` | Создаёт проект: `name`, абсолютный `local_path`, необязательны `description`, `repository`, `default_branch` (по умолчанию `main`); `201` и `{"id": ...}` |
| `GET /projects` | Страница `{items, next_cursor}`; фильтры `name`, `default_branch`, `bitrix_group_id`; сортировка `sort_by=name` или `created_at`, `direction`; `limit` 1–100, по умолчанию 20 |
| `GET`, `PATCH /projects/{id}` | Проект с полем `bitrix_groups`; пропущенные поля сохраняются, `null` очищает `description` или `repository` |
| `POST /projects/bulk-delete` | Удаление, `{"deleted": N}` |
| `PUT /projects/{id}/bitrix-groups` | Заменяет набор связанных проектов Битрикс24: `{"groups":[{"id":7,"name":"Сайт"}]}`, до 100; пустой список снимает связи |

Курсор хранит поле и направление сортировки, значение поля и UUID последней записи; UUID задаёт
порядок при равных значениях. Некорректный курсор — `400`.

### Задачи Битрикс24

| Метод и путь | Результат |
| --- | --- |
| `GET /bitrix/tasks` | Страница `items` и `next_start`. Параметры: `start`, `role` (`responsible` по умолчанию, `accomplice`, `auditor`, `creator`), `status` 1–7 (можно повторять), `group_id` (`0` — без проекта), `has_deadline`, `deadline_from`, `deadline_to` (ISO 8601 с поясом), `sort_by` (`id`, `deadline`, `priority`, `changed`), `direction` |
| `GET /bitrix/tasks/board` | Те же фильтры, выборка целиком до 500 задач: `items`, сводка `groups` по проектам и `truncated` |
| `GET /bitrix/tasks/{id}` | Карточка с описанием, приоритетом, проектом и тегами |
| `GET /bitrix/tasks/{id}/comments` | Комментарии по порядку публикации; `files` — вложения из чата задачи: `id`, `name`, `is_image` |
| `GET /bitrix/files/{id}/content` | Содержимое вложения потоком: изображение (тип по сигнатуре) открывается в браузере, остальное скачивается |
| `GET /bitrix/groups` | Проекты, где владелец вебхука участник, модератор или владелец |
| `GET /bitrix/plan` | «Мой план» Битрикс24: `owner_id`, `stages` (`id`, `title`, `unplanned`, `items`) и `truncated`. В колонках незавершённые задачи, где владелец вебхука участвует, до 200 в каждой |
| `GET /task-marks` | Своя очередь задач |
| `PUT`, `DELETE /task-marks/{task_id}` | Поставить метку `now`, `next` или `paused`; снять метку. Оба запроса идемпотентны |
| `GET /task-days` | Своя раскладка задач по дням |
| `PUT`, `DELETE /task-days/{task_id}` | Поставить задачу на день `{"day": "2026-12-16"}`; убрать из раскладки. Оба запроса идемпотентны |

Задачи выбираются по роли владельца вебхука. Комментарии задач нового формата лежат в чате задачи
и читаются через `im.dialog.messages.get` без системных сообщений (до 500); без права `im` маршрут
отвечает `503` с `code: "bitrix_scope_missing"`. Задачи без чата читаются через
`task.commentitem.getlist`, их вложения не показываются. Файлы чата скачиваются через
`im.v2.File.download` с тем же правом `im`; ссылка содержит токен вебхука и наружу не передаётся.

Если Битрикс24 отказал после первой страницы доски, например из-за лимита запросов, доска отдаёт
собранное с `truncated: true`.

## Правила

- `name` — 1–200 символов после обрезки пробелов. `local_path` — абсолютный путь Windows, UNC или
  POSIX; существование папки не проверяется.
- Вебхук читается при каждом запросе: сначала запись Credentials `bitrix.webhook_url`, при пустом
  `CREDENTIALS_URL`, недоступном Credentials или без записи — `BITRIX_WEBHOOK_URL`. Адрес должен
  быть HTTPS вида `/rest/<пользователь>/<токен>`. Без вебхука маршруты `/bitrix/*` отвечают `503` с
  `code: "bitrix_not_configured"`.
- Метки очереди и дни задач хранятся только в Осьминоге, в Битрикс24 ничего не пишется.
- `HTTP-обработчик → ProjectService → ProjectRepository`: сервис открывает транзакцию и получает
  репозиторий через фабрику; типовые CRUD-операции и курсор — в `services/common/crud.py`.

## Настройки

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `CREDENTIALS_URL` | `http://credentials:8000` | Источник вебхука; пусто — не обращаться |
| `CREDENTIALS_TOKEN`, `CREDENTIALS_TOKEN_FILE` | файл из тома | Токен Development в Credentials |
| `BITRIX_WEBHOOK_URL` | — | Запасной адрес вебхука |

## Связанные разборы

[Интеграция с bitrix-flow](../bitrix-flow.md): почему задачи читаются своим вебхуком.

## Тесты

`tests/test_development_postgres.py`, `test_development_migrations.py`, `test_development_bitrix.py`,
`test_project_service.py`.
