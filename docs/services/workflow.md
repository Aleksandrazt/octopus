# Workflow — фоновые задачи и сценарии

Надёжно запускает одиночные задачи Worker и линейные сценарии из нескольких шагов: хранит их в
PostgreSQL, публикует в Redis через outbox, ведёт переходы состояний, паузы и решения
пользователя. Workflow определяет, что и в каком порядке выполнить; [Task Manager](task-manager.md)
— когда и где.

## Место в стенде

| Параметр | Значение |
| --- | --- |
| Код | `services/workflow` |
| Сервис Compose | `workflow`, порт 8000 внутри сети |
| Сети | `apps`, `queue`, `database` |
| Тома | `secrets-workflow` (пароль роли, пароль Redis) |
| Данные | Схема `workflow`: `tasks` (команды и отметка публикации), `scenarios` (определения и прогресс запусков), `development_notifications` (устарела, не используется) |
| Вызывают | Gateway |
| Вызывает | Redis (поток `tasks`, хеши `task:<id>`) |

## API

Запросы идут через Gateway (`http://127.0.0.1:8000`).

| Метод и путь | Результат |
| --- | --- |
| `PUT /tasks/{task_id}` | Одношаговая задача `{type, input}`; `202` |
| `GET /tasks/{task_id}` | Состояние `queued`, `running`, `succeeded` (с `result`) или `failed` (с `error`) |
| `PUT /runs/{run_id}` | Линейный сценарий `{steps: [...]}`; `202` |
| `GET /runs/{run_id}` | Состояние, текущий или последний шаг, его `task_id`, результаты шагов в `completed`, причина ошибки |
| `PUT /runs/{run_id}/decision` | Решение по паузе: `resolved` или `cancel` |
| `GET /workflow/runs/{run_id}` (Gateway) | HTML-страница запуска: причина паузы, ветки, конфликтующие файлы |

```powershell
$taskId = [guid]::NewGuid()
$taskUrl = "http://127.0.0.1:8000/tasks/$taskId"
Invoke-RestMethod $taskUrl -Method Put -ContentType application/json -Body '{"type":"echo","input":{"text":"hello"}}'
Invoke-RestMethod $taskUrl
```

Повтор той же команды с тем же UUID снова даёт `202`; другая команда для того же UUID — `409`.
Аргументы сравниваются как JSONB: порядок ключей не важен, а `true` и `1` различаются.

### Линейный сценарий

```json
{"steps":[
  {"id":"first","type":"echo","input":{"text":"привет"}},
  {"id":"second","type":"echo","input_from":"first"}
]}
```

- Шаги выполняются по порядку. У каждого ровно одно из полей `input` и `input_from`; ссылка — на
  любой более ранний шаг, передаётся весь JSON-объект результата.
- `on_error` (`id`, `type`, `input`) — обработчик ошибки шага: оставшиеся шаги пропускаются,
  успешный обработчик даёт статус `recovered`, исходная причина остаётся в `error`.
- `on_cancel` внутри `on_error` превращает обработку в паузу: после успешной диагностики запуск
  получает `waiting_for_input`, её результат (например, конфликтующие файлы) лежит в `completed`.
- Решение `{"decision":"resolved"}` проверяет слияние в Git задачей `git_verify_merge`: целевая
  ветка активна и содержит оба коммита, зафиксированных при конфликте. Успех — `recovered`, иначе
  `409` и пауза сохраняется. `{"decision":"cancel"}` запускает команду из `on_cancel`: успех —
  `cancelled`, ошибка — `failed`. Повтор того же решения возвращает снимок, другое решение —
  `409`. Ошибка доставки проверки — `503`, пауза сохраняется.
- Результат слияния `outcome: conflict` считается ошибкой шага.

## Состояния

Задача: `queued` → `running` → `succeeded` или `failed`. Сценарий: `running`, пауза
`waiting_for_input` (причины `manual_action`, `merge_conflict`, `development_review`) и итог
`succeeded`, `recovered`, `failed` или `cancelled`. Диаграмма — [StateMachine.svg](../diagrams/StateMachine.svg).

## Правила

- Принимаются только известные типы задач (`WorkerTask`). Задачи записи требуют
  `confirmed: true`, и их аргументы нельзя брать из результата другого шага.
- Два независимых фоновых цикла: публикация неопубликованных команд в Redis (outbox) и обработка
  переходов. UUID задачи не даёт опубликовать её дважды при перезапуске между записью в Redis и
  отметкой в PostgreSQL.
- Переход записывается, только если запуск активен и текущий `task_id` совпадает со снимком.
  Если ключ опубликованной команды исчез из Redis, задача и сценарий завершаются ошибкой; при
  повреждённом JSON результата задача получает `failed` с причиной.
- После трёх ошибок подряд в любом цикле `/health` отвечает `503` до следующего успешного цикла.

## Настройки

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `REDIS_URL` | `redis://redis:6379/0` | Адрес Redis |
| `REDIS_PASSWORD_FILE` | файл из тома | Пароль Redis |
| `DEVELOPMENT_LOOKUP_SECONDS`, `GIT_COMMAND_SECONDS`, `WORKER_RESPONSE_MARGIN_SECONDS` | 3, 20, 4 | Бюджет задачи Worker |
| `VERIFICATION_QUEUE_SECONDS` | 15 | Ожидание проверки слияния в очереди |
| `DECISION_RESPONSE_MARGIN_SECONDS` | 2 | Запас Gateway на запись решения |

## Тесты

`tests/test_workflow_service.py`, `test_workflow_repository.py`; со стендом —
`test_task_queue.py`, `test_scenarios.py` (`QUEUE_TEST_GATEWAY_URL`) и
`test_workflow_git_compose.py` (`WORKFLOW_GIT_FIXTURE`).
