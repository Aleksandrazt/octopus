# Локальный запуск

## Требования

- Docker Desktop с запущенным Linux-движком и Docker Compose с поддержкой `--wait`.
- PowerShell для приведённых ниже команд.
- Для локальных Python-тестов — Python 3.13; для Go-тестов — Go 1.25.1 или новее.

Для запуска контейнеров Python и Go на компьютере не требуются: сборка выполняется внутри Docker.
Все команды запуска стенда выполняются из корня репозитория.

## Настройки и запуск

Перейди в локальную копию проекта, например:

```powershell
Set-Location F:\Code\conductor
```

Стенд запускается без ручной подготовки настроек:

```powershell
docker compose up -d --build --wait
```

При первом запуске всё необходимое создаётся автоматически:

1. `secrets-init` создаёт в томе `secrets` случайные пароль администратора PostgreSQL,
   пароли ролей сервисов с базой, мастер-ключ Credentials и токен, по которому
   Publications читает значения из Credentials. Существующие файлы он не меняет.
   Затем он раскладывает каждому сервису в его том `secrets-<сервис>` только нужные
   ему файлы: пароль своей роли, а Credentials ещё мастер-ключ и список токенов.
   Остальные сервисы не видят ни чужих паролей, ни мастер-ключа, ни пароля
   администратора. Тома сервисов пересобираются при каждом запуске, удалять их можно.
2. PostgreSQL инициализирует базу с паролем администратора из тома.
3. `db-init` создаёт роли и схемы сервисов.
4. Сервисы применяют миграции Alembic и стартуют.

Настройки сервиса Compose берёт из его `services/<сервис>/.env.example`, а необязательный
`services/<сервис>/.env` их переопределяет. Создай `.env` сервиса, только когда нужно
задать свои значения: адрес вебхука Битрикс24, ключи AI, токен бота и т. п. В шаблоне
Gateway указаны адреса сервисов внутри сети Compose.

Корневой `.env` тоже необязателен. В нём задаются имя базы и администратора
(`POSTGRES_DB`, `POSTGRES_USER`) и начальные значения секретов из `.env.example`.
Начальное значение используется, только пока файла секрета ещё нет: так можно подключить
стенд к базе, созданной раньше со своими паролями. Локальные `.env` исключены из Git;
реальные пароли не должны попадать в `.env.example`.

Том `secrets` хранит мастер-ключ, без которого сохранённые учётные данные не расшифровать.
`docker compose down -v` удаляет его вместе с базой. Чтобы сохранить копию ключа:

```powershell
docker compose run --rm --no-deps --entrypoint cat credentials /run/conductor/secrets/credentials_keys
```

Если настройки Worker остались в прежнем каталоге `services/execution-worker`,
перенеси их значения в `services/execution_worker/.env`. Имя сервиса в Compose
по-прежнему `execution-worker`.

### Переход со старой схемы настроек

Раньше пароли лежали в `infrastructure/.env` и в `DB_*` из `.env` сервисов, а ключи
Credentials — в `services/credentials/.env`. Чтобы существующая база продолжила работать:

1. Перенеси `POSTGRES_PASSWORD` в корневой `.env`, а `DB_PASSWORD` каждого сервиса —
   в `<СЕРВИС>_DB_PASSWORD` там же, например `DEVELOPMENT_DB_PASSWORD`.
2. Удали строки `DB_*` из `.env` сервисов: Compose задаёт подключение сам, а непустая
   переменная окружения важнее файла секрета.
3. Ключи `CREDENTIALS_KEYS` и `SERVICE_TOKENS` в `services/credentials/.env` и
   `CREDENTIALS_TOKEN` в `services/publications/.env` можно оставить: они важнее
   созданных файлов. Либо перенеси `CREDENTIALS_KEYS` в корневой `.env` до первого
   запуска `secrets-init`, а из `.env` сервисов удали.
4. Файл `infrastructure/.env` больше не читается, его можно удалить.

Порты Go-сервисов и соответствующие настройки Gateway:

| Сервис | Настройка в его `.env` | Настройка в `services/gateway/.env` |
| --- | --- | --- |
| Task Manager | `PORT=8080` | `TASK_MANAGER_URL=http://task-manager:8080` |
| Notifications | `PORT=8081` | `NOTIFICATIONS_URL=http://notifications:8081` |

При изменении порта обнови соответствующий URL в Gateway. Имена `task-manager` и
`notifications` разрешаются внутри сети Compose. Порты приложений на хост не публикуются,
кроме общей точки входа Gateway на `127.0.0.1:8000` и веб-интерфейса на `127.0.0.1:3000`. PostgreSQL доступен с хоста
на `127.0.0.1:15432`.

Go-сервисы по умолчанию слушают все интерфейсы, как нужно внутри контейнера. Чтобы при
запуске вне Docker сервис был доступен только с этого компьютера, задай
`HTTP_HOST=127.0.0.1`. Go-тесты всегда слушают `127.0.0.1`, поэтому брандмауэр Windows
не запрашивает для них доступ.

Роли и схемы сервисов создаёт одноразовый контейнер `db-init`. Compose запускает его
после готовности PostgreSQL, а сервисы с базой (Development, Workflow, Wishlist, Diary,
Credentials, Publications) стартуют только после его успешного завершения.

`db-init` подключается под администратором с паролем из тома `secrets` и для каждого
файла `<сервис>_db_password` создаёт роль с `LOGIN` и этим паролем, если такой роли ещё
нет, и схему во владении этой роли. Роль и схема называются как сервис. Сам сервис
получает тот же пароль через `DB_PASSWORD_FILE`. Существующие роли и схемы не меняются,
поэтому повторный запуск на готовой базе ничего не делает. Чтобы сменить пароль уже
созданной роли, выполни `ALTER ROLE` в `psql` и запиши новый пароль в файл тома.

Отчёт о созданных секретах, ролях и схемах:

```powershell
docker compose logs secrets-init db-init
```

Чтобы проверить базу без запуска сервисов, выполни `docker compose run --rm db-init`.
Новый сервис с базой добавляется в `DATABASE_SERVICES` в
`services/secrets_init/specs.py` и получает блок `environment` в `docker-compose.yaml`
по образцу Wishlist: `<<: *database`, `DB_USER` с именем сервиса,
`DB_PASSWORD_FILE` и том `secrets-<сервис>` только для чтения. Тот же том нужно
подключить к `secrets-init` в `/run/conductor/services/<сервис>` и объявить в `volumes`.

Проверь конфигурацию, собери образы и дождись готовности контейнеров:

```powershell
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps -a
```

Compose запускает Development после готовности PostgreSQL. При каждом запуске
контейнер выполняет `alembic upgrade head`, затем запускает API. Alembic хранит
текущую ревизию в `development.alembic_version`. При ошибке миграции контейнер
завершается. Вывод команды доступен через `docker compose logs development`.

У тринадцати контейнеров ожидается состояние `healthy`: десять приложений,
веб-интерфейс, PostgreSQL и Redis. Контейнеры `secrets-init` и `db-init` после работы
остаются в состоянии `exited (0)`. Веб-интерфейс открывается по адресу
`http://127.0.0.1:3000`.
Go-образы собираются в два этапа вместе с локальным модулем `services/common_go`;
готовый бинарник работает под непривилегированным пользователем.

## Фоновые задачи через Gateway

После запуска отправь одношаговый сценарий через Gateway и прочитай его состояние:

```powershell
$taskId = [guid]::NewGuid()
$taskUrl = "http://127.0.0.1:8000/tasks/$taskId"
Invoke-RestMethod $taskUrl -Method Put -ContentType application/json -Body '{"type":"echo","input":{"text":"hello"}}'
Invoke-RestMethod $taskUrl
```

При первом и повторном запросе с одинаковой командой Gateway возвращает `202`.
При изменении команды для того же UUID ответ — `409`. Аргументы сравниваются как
PostgreSQL JSONB: порядок ключей объекта произвольный, а `true` и `1` различаются.
После `202` задача может ещё ожидать исполнения. Повтори GET, чтобы увидеть
`succeeded` с полем `result` или `failed` с полем `error`. В `WORKER_URLS`
можно перечислить адреса нескольких исполнителей через запятую.
Для сквозного теста укажи адрес Gateway стенда в `QUEUE_TEST_GATEWAY_URL` и запусти
`python -m pytest tests/test_task_queue.py`. Тест создаёт две задачи на этом стенде.

### Линейный сценарий

`PUT /runs/{run_id}` принимает UUID запуска и список шагов. Пример тела запроса:

```json
{"steps":[
  {"id":"first","type":"echo","input":{"text":"привет"}},
  {"id":"second","type":"echo","input_from":"first"}
]}
```

Шаги выполняются по порядку. Для каждого укажи ровно одно из полей `input` и
`input_from`. Ссылка может указывать на любой более ранний шаг этого запуска.
Workflow передаёт весь JSON-объект результата. Несовместимый тип результата
завершает запуск со статусом `failed`.

Чтобы обработать ошибку команды, добавь к её шагу объект `on_error` с полями
`id`, `type` и `input`. Имена основных шагов и обработчиков должны быть
уникальны в пределах запуска. Например, у шага `git_write` с действием
`merge` можно задать обработчик `git_merge_state` с UUID проекта в `input`.
Workflow считает результат слияния `outcome: conflict` ошибкой шага.
При ошибке Workflow сохраняет причину в `error`, пропускает оставшиеся
основные шаги и запускает обработчик. Если обработчик выполнен успешно,
статус запуска становится `recovered`, а исходная причина остаётся в `error`.
При ошибке обработчика или его отсутствии статус запуска становится `failed`.

Чтобы остановиться после диагностики, добавь к `on_error` объект `on_cancel`
с уникальным `id`, `type` и `input`. Например, для отмены слияния укажи тип
`git_write`, действие `merge_abort`, UUID проекта и `confirmed: true`.
После успешной диагностики запуск получит статус `waiting_for_input`, а её
результат с конфликтующими файлами будет доступен в `completed`.

Отправь решение через `PUT /runs/{run_id}/decision`:

- `{"decision":"resolved"}` проверяет слияние в Git. Целевая ветка должна
  быть активной и содержать оба коммита, зафиксированных при конфликте.
  После успешной проверки запуск переходит в `recovered`. Если слияние или
  конфликт ещё есть, Workflow возвращает `409` и сохраняет паузу.
- `{"decision":"cancel"}` запускает команду из `on_cancel`. Успех команды
  переводит запуск в `cancelled`, ошибка — в `failed`.

Повтор того же решения возвращает текущий снимок запуска. Другое решение для
того же запуска или решение до начала паузы возвращает `409`.

Экран запуска доступен по `http://127.0.0.1:8000/workflow/runs/{run_id}`.
На нём видны причина паузы, ветки и список конфликтующих файлов.
Проверка слияния идёт через Redis и Task Manager до транзакции записи решения.
Ошибка доставки, ошибка Worker или отсутствие исходных коммитов в сохранённых
данных возвращают `503` с причиной. Запуск сохраняет паузу.

Таймаут Worker складывается из `DEVELOPMENT_LOOKUP_SECONDS` (3),
`GIT_COMMAND_SECONDS` (8) и `WORKER_RESPONSE_MARGIN_SECONDS` (4).
Workflow добавляет `VERIFICATION_QUEUE_SECONDS` (15) для ожидания в очереди,
а Gateway добавляет `DECISION_RESPONSE_MARGIN_SECONDS` (2) для записи решения.
Compose передаёт общие значения из окружения запуска.

`GET /runs/{run_id}` возвращает состояние, имя текущего или последнего шага,
его `task_id`, результаты завершённых шагов в `completed` и причину ошибки.
Повторная отправка того же определения с тем же UUID сохраняет прогресс. При
изменении определения для занятого UUID Gateway возвращает `409`.

## Просмотр Git-репозитория проекта

Подключи один доверенный локальный репозиторий к Worker. Для связанного рабочего
дерева Git также должны быть доступны пути к метаданным из файла `.git`.
Создай локальный файл `compose.git.local.yaml`:

```yaml
services:
    execution-worker:
        environment:
            GIT_PROJECT_PATH: ${GIT_PROJECT_PATH:?Укажи абсолютный путь к репозиторию}
        volumes:
            - type: bind
              source: ${GIT_PROJECT_PATH:?Укажи абсолютный путь к репозиторию}
              target: /git-project
              read_only: true
              bind:
                  create_host_path: false
```

Укажи в `GIT_PROJECT_PATH` тот же абсолютный путь, который записан в
`local_path` проекта. Перед запуском подготовь роли и схемы PostgreSQL
по инструкции выше.

Для Windows-репозитория правила обработки окончаний строк должны быть доступны
в контейнере. Если `core.autocrlf` задан только в глобальной конфигурации Git
на хосте, задай то же значение в локальной конфигурации репозитория или
зафиксируй правила проекта в `.gitattributes`.

```powershell
$env:GIT_PROJECT_PATH = 'F:/Code/git-example'
docker compose -f docker-compose.yaml -f compose.git.local.yaml up -d --build --wait
```

Отправь `PUT /tasks/{task_id}` через Gateway с новым UUID задачи и телом:

```json
{
  "type": "git_status",
  "input": {"project_id": "f27a2ed5-d06a-4f29-b962-c4e12c9f8526"}
}
```

Читай результат через `GET /tasks/{task_id}`. Поле `branch` содержит текущую ветку
или `null` при detached HEAD. Поле `dirty` учитывает изменения в индексе,
рабочем дереве и неотслеживаемые файлы. Незакоммиченные изменения внутри
подмодулей пропускаются.

Для просмотра изменений отправь на тот же маршрут новую задачу с типом
`git_diff` и тем же `input.project_id`. Результат содержит текст diff для
индекса (`staged`) и рабочего дерева (`unstaged`), а также список путей
неотслеживаемых файлов (`untracked`). Флаги `truncated.staged`,
`truncated.unstaged` и `truncated.untracked` показывают, какой вывод Git
превысил лимит 64 КиБ. В списке остаются только целые пути.

Для просмотра истории отправь задачу с типом `git_log`. В `input` передай
`project_id` и при необходимости `limit`, целое число от 1 до 100, по умолчанию
20. В `result.commits` приходят хеш, время автора, имя автора и тема каждого
коммита из истории `HEAD`. Поле `result.truncated` показывает, что вывод
достиг лимита числа коммитов или 64 КиБ и часть истории пропущена.

### Черновик сообщения коммита

Чтобы установить Claude Code в Worker, добавь в существующий `compose.git.local.yaml`
в секцию `services.execution-worker`:

```yaml
build:
    args:
        CLAUDE_CODE_VERSION: "stable"
```

Укажи `ANTHROPIC_API_KEY` в локальном `services/execution_worker/.env`.
Сценарий передаёт Anthropic содержимое diff индекса. Добавь в индекс изменения,
которые можно отправить провайдеру.

```powershell
$env:CLAUDE_CODE_TIMEOUT_SECONDS = '60'
docker compose -f docker-compose.yaml -f compose.git.local.yaml up -d --build --wait
```

Значение `0` выключает генерацию. Переменная задаёт время ответа CLI в секундах.
Проверь версию командой `docker compose exec execution-worker claude --version`
с теми же файлами Compose. [Установка Claude Code](https://code.claude.com/docs/en/setup)

Отправь `PUT /runs/{run_id}` с новым UUID запуска и UUID подключённого проекта:

```json
{
  "steps": [
    {"id": "diff", "type": "git_diff", "input": {"project_id": "f27a2ed5-d06a-4f29-b962-c4e12c9f8526"}},
    {"id": "draft", "type": "git_commit_message", "input_from": "diff"}
  ]
}
```

После `succeeded` скопируй текст из `completed.draft.result.message` ответа
`GET /runs/{run_id}`. При пустом или обрезанном diff индекса запуск возвращает
`failed` с причиной. Коммит выполняется вручную.

Для отдельного черновика PR/MR передай в шаг `git_diff` параметры `from_ref`
и `to_ref`. Следующий шаг `git_pr_description` с `input_from` вернёт Markdown
в поле `description`.

### Сценарий разработки из задачи Битрикс24

В `services/development/.env` укажи `BITRIX_WEBHOOK_URL` с HTTPS-адресом
входящего вебхука и правом чтения задач. Development использует ID владельца
вебхука как фильтр ответственного. `GET /bitrix/tasks` возвращает `items`
и `next_start`. Передай `start` для следующей страницы и `deadline_from` /
`deadline_to` в формате ISO 8601 с часовым поясом для фильтрации по срокам.
`GET /bitrix/tasks/{task_id}` возвращает карточку с описанием задачи.
[Список задач](https://apidocs.bitrix24.com/api-reference/tasks/tasks-task-list.html)
· [Карточка задачи](https://apidocs.bitrix24.com/api-reference/tasks/tasks-task-get.html)

Подключи основной Git-репозиторий с правом записи и настрой Claude Code,
как в разделе о черновиках. Для автоматизации выставь больший бюджет в окружении
запуска Compose, например `$env:CLAUDE_CODE_TIMEOUT_SECONDS = '300'`: Compose задаёт
эту переменную Worker и Task Manager через `environment`, поэтому значение из `.env`
сервиса не применяется. В `services/execution_worker/.env` можно
указать `DEVELOPMENT_CHECK_COMMANDS` как JSON-массив массивов аргументов,
например `[["python", "-m", "pytest"]]`. Команды запускаются в worktree и
должны быть доступны в образе Worker. Пустой список пропускает запуск команд.

Запусти через `PUT /development/runs/{run_id}` с новым UUID:

```json
{
  "project_id": "f27a2ed5-d06a-4f29-b962-c4e12c9f8526",
  "bitrix_task_id": 42,
  "instructions": "Добавь проверку пустого ввода",
  "confirmed": true
}
```

Worker создаёт ветку `conductor/run-<run_id>` от настроенной ветки проекта и
worktree в `.git/conductor-runs/<run_id>`. Исходная рабочая копия доступна для
ручной работы. Claude Code получает инструменты чтения и редактирования в
worktree, а сборку и тесты запускает Worker по конфигурации. После замечаний
ревью или ошибки проверок выполняется одна автоматическая попытка исправления.

Проверяй запуск через `GET /runs/{run_id}`, историю через
`GET /development/runs?limit=20&offset=0`. Статус `waiting_for_input` с
`pause: development_review` означает, что доступны изменения и инструкция
`completed.review.result.manual_test`. После ручной проверки отправь
`{"decision":"approve"}` на `PUT /runs/{run_id}/decision`. Запуск подготовит
черновики по текущему состоянию worktree. Решение `cancel` завершает сценарий,
сохраняя worktree для ручного разбора. Если Git на хосте и в контейнере видит
разные пути, после завершения сценария для ручного коммита вызови
`git worktree repair <путь-к-worktree>` из основного репозитория на хосте.

После слияния ветки запуска в текущую ветку проекта можно отправить через
`PUT /tasks/{task_id}` задачу `git_cleanup_worktree` с `input.project_id`,
`input.run_id` и `input.confirmed: true`. Worker удаляет чистый worktree и
слитую ветку безопасной командой Git. Если пути worktree уже переоформлены
для хоста, выполни уборку на хосте через `git worktree remove` и `git branch -d`.

Для повторной проверки отправь `PUT /development/runs/{run_id}/review/{request_id}`
с новым UUID запроса и телом `{}`. Поле `feedback` передаёт замечания Claude Code
для исправления перед проверкой. Повтор с тем же UUID и замечаниями возвращает
UUID той же задачи. При ошибке проверки запуск снова ждёт ручного действия и
предлагает повторить проверку или отменить сценарий.

После создания PR/MR отправь `POST /development/runs/{run_id}/completion`
с `{"pull_request_url":"https://git.example/project/pull/42"}`. Ответ `description`
можно скопировать в Битрикс24 для ручного закрытия задачи.

Для уведомлений укажи `NOTIFICATIONS_URL=http://notifications:8081` в
`services/workflow/.env`, а `TELEGRAM_BOT_TOKEN` и `TELEGRAM_CHAT_ID` в
`services/notifications/.env`. `GATEWAY_PUBLIC_URL` задаёт адрес Gateway для
ссылки в сообщении. Workflow сохраняет события ожидания ручной проверки,
ошибки, отмены и успеха в PostgreSQL и повторяет доставку при временной ошибке.
При сбое после отправки сообщения возможна повторная доставка.

### Ветки, сравнение и stash

Во всех задачах укажи `input.project_id`. Для разницы между ветками или
коммитами добавь к `git_diff` пару `from_ref` и `to_ref`.

| Тип задачи | Дополнительные поля `input` | Результат |
| --- | --- | --- |
| `git_branches` | Без дополнительных полей | Локальные и известные Git удалённые ветки, хеши и признак текущей ветки |
| `git_branches` | `base` | Кандидаты на удаление, слитые в указанную локальную ветку |
| `git_stashes` | Без дополнительных полей | Номера, хеши и описания записей stash |
| `git_stashes` | `index` | Diff выбранной записи stash |
| `git_merge_state` | Без дополнительных полей | Конфликтующие файлы и признак готовности к ручному коммиту |

### Сверка `.env` с шаблонами

Задача `project_env` с `input.project_id` находит в репозитории проекта отслеживаемые
Git шаблоны `.env.example`, `.env.sample`, `.env.template` и `.env.dist` и сравнивает
каждый с `.env` в том же каталоге. Каталоги из `.gitignore`, например `node_modules`,
не просматриваются.

```powershell
$taskId = [guid]::NewGuid()
$body = @{ type = 'project_env'; input = @{ project_id = '<UUID проекта>' } } | ConvertTo-Json
Invoke-RestMethod "http://127.0.0.1:8000/tasks/$taskId" -Method Put -ContentType application/json -Body $body
(Invoke-RestMethod "http://127.0.0.1:8000/tasks/$taskId").result.files |
    ForEach-Object { $_.env_file; $_.snippet }
```

Для каждого шаблона в `files` возвращаются:

| Поле | Значение |
| --- | --- |
| `template`, `env_file` | Пути шаблона и `.env` относительно корня репозитория |
| `env_exists` | Есть ли `.env`; если нет, все переменные шаблона попадают в `missing` |
| `missing` | Переменные шаблона, которых нет в `.env`: `key`, значение-пример `example` и комментарий `comment` над ней в шаблоне |
| `empty` | Переменные, пустые в `.env`, хотя шаблон предлагает значение |
| `extra` | Переменные `.env`, которых нет в шаблоне: устаревшие или с опечаткой |
| `snippet` | Недостающие переменные с комментариями для вставки в конец `.env` |
| `ok`, `error` | Всё ли заполнено и причина, если файл не удалось прочитать |

Общий `ok` истинен, когда настроены все `.env`. Значения из `.env` в ответ не
попадают, только имена переменных; примеры значений берутся из шаблона. Файлы
больше 256 КиБ и ссылки за пределы репозитория не читаются.

Недостающие значения задаёт задача `project_env_set`. Она работает с
`GIT_ALLOW_WRITE: "1"` в окружении Worker, как остальные операции записи:

```json
{
  "type": "project_env_set",
  "input": {
    "project_id": "<UUID проекта>",
    "template": ".env.example",
    "values": {"DB_PASSWORD": "новый-пароль", "BOT_TOKEN": "123:abc"},
    "confirmed": true
  }
}
```

`template` — путь шаблона из результата `project_env`. Запись идёт в `.env` рядом
с ним, а в `values` допускаются только переменные этого шаблона, поэтому опечатка в
имени возвращает ошибку. Строка существующей переменной заменяется на месте, отсутствующая
переменная дописывается в конец вместе с комментарием из шаблона, остальное
содержимое `.env` и переводы строк сохраняются. Новый `.env` создаётся с правами
только для владельца. Значения с пробелами, `#` или `$` записываются в одинарных
кавычках; значения из нескольких строк и с одинарной кавычкой задай вручную.
Файл заменяется целиком за один шаг, поэтому при сбое не остаётся наполовину
записанного `.env`. В ответе — новая сверка этого файла и списки `updated` и `added`.

### Диагностика и разрешение конфликтов через Claude Code

В `PUT /tasks/{task_id}` передавай `project_id` в `input` для всех операций.

| Тип задачи | Дополнительные поля `input` | Результат |
| --- | --- | --- |
| `claude_git_diagnose` | `action` со значением `status`, `fetch`, `pull`, `merge`, `stash_apply` или `stash_pop` | План и текущее состояние репозитория |
| `claude_git_conflict_proposal` | Путь `path` конфликтующего UTF-8 файла, `confirmed: true` | Предлагаемый текст файла, `path` и `expected_fingerprint` |
| `git_apply_conflict` | `path`, утверждённый `content`, `expected_fingerprint`, `confirmed: true` | Обновлённое состояние репозитория |

Запрос предложения передаёт текст только выбранного файла. Посмотри текст
предложения перед применением. Worker заносит исправленный файл в индекс,
если отпечаток файла и записей индекса совпадает с сохранённым в предложении.
Двоичные конфликты и конфликты с удалением файла разбираются вручную.

### Операции записи

Для доверенного репозитория добавь `GIT_ALLOW_WRITE: "1"` в окружение Worker
в локальном файле Compose и замени `read_only: true` на `read_only: false`.
Для каждой операции отправляй отдельную задачу `git_write` с новым UUID задачи.
В `input` передавай UUID проекта, `confirmed: true`, действие `action` и его аргументы.

| `action` | Дополнительные поля `input` | Действие |
| --- | --- | --- |
| `branch_create` | `branch`, необязательный `start_ref` с умолчанием `HEAD` | Создать локальную ветку |
| `switch` | `branch` | Переключить локальную ветку при чистом рабочем дереве |
| `branch_delete` | `branch`, `base`, `expected_hash` из списка кандидатов | Удалить слитую локальную ветку через `git branch -d` |
| `fetch` | Без дополнительных полей | Получить обновления с настроенного remote |
| `pull` | `expected_branch` из свежего статуса | Обновить чистую текущую ветку через `git pull --ff-only` |
| `merge` | Исходная `branch` и целевая `expected_branch` | Начать слияние с остановкой перед ручным коммитом |
| `merge_abort` | Без дополнительных полей | Отменить незавершённое слияние |
| `stash_create` | Необязательные `message` и `include_untracked` | Сохранить изменения, по умолчанию только отслеживаемые |
| `stash_apply`, `stash_pop`, `stash_drop` | `index` и `expected_hash` из списка stash | Применить, применить с удалением или удалить запись |

При конфликте смотри `result.outcome` и `result.state.files`. Для слияния после
ручного разрешения и добавления файлов в индекс проверь `git_merge_state`.
Если `ready_for_commit` истинно, заверши слияние вручную.

`main` и `master` защищены от удаления. Другие защищённые ветки укажи через
`GIT_PROTECTED_BRANCHES` списком через запятую. Для записи используй один Worker
на репозиторий и дождись завершения задачи перед изменением репозитория на хосте.
Worker резервирует UUID операции в `.git/conductor-operations` перед записью.
Если ответ потерян, проверь состояние Git перед отправкой новой задачи.
Для приватного remote передай Worker отдельные учётные данные. Для SSH также
настрой проверку ключа сервера. Интерактивный ввод пароля в фоновой задаче
недоступен.

## Покупки, дневник, учётные данные и публикации

Сервисы применяют миграции при запуске, как Development. Запросы отправляй в
Gateway по адресу `http://127.0.0.1:8000`. Списки возвращают `{items, next_cursor}`,
принимают `limit` от 1 до 100 и курсор `cursor` из предыдущей страницы.
Массовое удаление `POST .../bulk-delete` принимает массив UUID и возвращает `{"deleted": N}`.

### Планируемые покупки (Wishlist)

| Метод и путь | Результат |
| --- | --- |
| `POST /wishlist/items` | Создаёт покупку, обязательно только `title` |
| `GET /wishlist/items` | Фильтры `status`, `priority` (можно повторять) и `category`; сортировка `sort_by=title`, `created_at`, `priority` или `price` |
| `GET`, `PATCH /wishlist/items/{id}` | Чтение и частичное изменение |
| `POST /wishlist/items/bulk-delete` | Удаление |

Статусы: `planned`, `in_progress`, `purchased`, `cancelled`; приоритеты `low`,
`medium` (по умолчанию) и `high`. Для цены нужна трёхбуквенная валюта. При переходе
в `purchased` без `purchased_at` сервис ставит текущую дату и очищает её при другом
статусе. Противоречащее данным изменение, например дата покупки у незавершённой
позиции, возвращает `409`. При сортировке по цене позиции без цены идут как самые дешёвые.

### Дневник (Diary)

| Метод и путь | Результат |
| --- | --- |
| `POST /diary/entries` | Запись за `entry_date`; `title` и `text` необязательны |
| `GET /diary/entries` | История по дате, новые первыми; `date_from`, `date_to`, `direction=asc` |
| `GET`, `PATCH /diary/entries/{id}` | Запись с фотографиями и её изменение |
| `POST /diary/entries/{id}/photos` | Multipart-поле `file` и необязательное `caption` |
| `GET /diary/photos/{id}/content` | Файл фотографии |
| `PATCH`, `DELETE /diary/photos/{id}` | Подпись и место (`position`) или удаление |
| `POST /diary/entries/bulk-delete` | Удаление записей вместе с файлами |

```powershell
$entry = Invoke-RestMethod http://127.0.0.1:8000/diary/entries -Method Post -ContentType 'application/json; charset=utf-8' -Body '{"entry_date":"2026-12-09","text":"Первый снег"}'
curl.exe -F "file=@C:\Photos\snow.jpg" -F "caption=Сад" "http://127.0.0.1:8000/diary/entries/$($entry.id)/photos"
```

Принимаются JPEG, PNG, GIF и WebP; формат определяется по содержимому файла.
Файл больше `MAX_PHOTO_BYTES` возвращает `413`, другой формат — `415`.
Файлы хранятся в volume `diary_files`.

### Учётные данные (Credentials)

Мастер-ключ и токен Publications создаёт `secrets-init` при первом запуске, см.
[Настройки и запуск](#настройки-и-запуск). Ключ хранится только в томе `secrets`:
без него сохранённые значения не расшифровать, поэтому сохрани его копию вне
репозитория.

Свой ключ задаётся в `CREDENTIALS_KEYS` файла `services/credentials/.env`: непустая
переменная важнее файла тома. Для ротации поставь новый ключ первым через запятую:
`k2:<новый>,k1:<старый>`. Старые значения продолжат расшифровываться, а при замене
значения перешифруются новым ключом. Сгенерировать ключ:

```powershell
.\.venv\Scripts\python.exe -c "import base64,os;print('k1:'+base64.urlsafe_b64encode(os.urandom(32)).decode())"
```

| Метод и путь | Результат |
| --- | --- |
| `POST /credentials` | `name`, `kind` (`password`, `api_key`, `token`, `webhook`, `server`, `session`, `note`, `custom`), `value`; необязательны `group`, `source`, `username`, `url`, `notes`, `fields`, `key` и `allowed_services` |
| `GET /credentials` | Метаданные без значений; `search` по названию, логину, адресу, источнику и доп. полям, `kind`, `group`, `key` |
| `GET`, `PATCH /credentials/{id}` | Метаданные и изменение; новое `value` перешифровывается |
| `POST /credentials/{id}/reveal` | Расшифрованное значение для копирования |
| `POST /credentials/bulk-delete` | Удаление |
| `GET /credentials/groups` | Группы и число записей в каждой |
| `GET /credentials/export` | Все записи с открытыми значениями в формате `conductor.credentials` |
| `POST /credentials/import` | Загрузка файла экспорта; ответ `{"created": n, "updated": m}` |

`group` объединяет записи в списке, `source` подписывает, откуда взято значение:
«выдал администратор портала», «личный кабинет Selectel».

`fields` — открытые доп. поля `[{"name": "Модель", "value": "deepseek-flash"}]`, не больше
50: настройки API-ключа (модель, профиль, лимиты), строка подключения, хост и порт
сервера. Они не шифруются, поэтому секрет кладут только в `value`. Сервис с доступом
получает их вместе со значением: `GET /internal/secrets/{key}` отвечает
`{"value": "...", "fields": {"Модель": "deepseek-flash"}}`. В веб-интерфейсе форма
подстраивается под вид записи и предлагает подходящие поля, а строка
`ssh -p 2763 user@host` в поле «Строка подключения» сама заполняет пользователя, хост
и порт; её можно скопировать прямо из списка.

Файл экспорта содержит открытые значения и `"format": "conductor.credentials"`,
`"version": 1`. Импорт принимает такой файл целиком в одной транзакции: запись с
машинным ключом заменяет запись с тем же ключом, запись без ключа — запись без ключа
с тем же названием в той же группе, остальные создаются. Ошибка в любой записи
отменяет импорт. Ответы с открытыми значениями отдаются с `Cache-Control: no-store`.

Сервис получает значение по машинному ключу `key`, только если он указан в
`allowed_services` записи. Этот маршрут Gateway не открывает. Значения не
возвращаются в списках и не записываются в журналы.

### Публикации в Telegram (Publications)

Отложенные сообщения планирует сам Telegram, поэтому Publications работает от
твоего аккаунта через клиентский API. Один раз подключи аккаунт:

1. На [my.telegram.org](https://my.telegram.org) в разделе API development tools создай приложение и запиши `api_id` и `api_hash`.
1. Укажи `TELEGRAM_API_ID` в `services/publications/.env` и запусти стенд.
1. Выполни вход. Скрипт спросит `api_hash`, если не задан `TELEGRAM_API_HASH`, затем Telethon спросит номер, код из Telegram и пароль двухэтапной проверки, если он включён:

```powershell
docker compose run --rm publications python -m services.publications.telegram_login
```

Сессия и `api_hash` сохраняются в Credentials с доступом только для Publications.
Сессия даёт полный доступ к аккаунту; чтобы отозвать её, заверши сеанс в
настройках Telegram в разделе «Устройства».

Ключи AI-провайдеров добавь в Credentials с `allowed_services: ["publications"]`
и ключами `publications.openai_api_key` и `publications.deepseek_api_key`. Для
начальной настройки можно задать `OPENAI_API_KEY` и `DEEPSEEK_API_KEY` в `.env`,
но запись в Credentials важнее. Модели по умолчанию — `gpt-4.1-mini` и `deepseek-chat`,
их меняют `OPENAI_MODEL` и `DEEPSEEK_MODEL`.

| Метод и путь | Результат |
| --- | --- |
| `POST /publications` | Черновик: `text` до 4096 символов, `title`, `parse_mode` (`html` или `markdown`) |
| `GET /publications` | Список, фильтр `status` |
| `GET`, `PATCH /publications/{id}` | Публикация с иллюстрациями и изменение черновика |
| `POST /publications/{id}/illustrations` | Иллюстрация в альбом, не больше 10 |
| `GET /publications/illustrations/{id}/content`, `PATCH`, `DELETE /publications/illustrations/{id}` | Файл, место в альбоме, удаление |
| `POST /publications/{id}/reviews` | AI-проверка: `provider` (`openai`, `deepseek`), `kind` (`spelling`, `facts`, `analysis`), `mode` (`rewrite`, `recommendations`) |
| `GET /publications/{id}/reviews` | История проверок |
| `GET /publications/channels` | Каналы, где аккаунт может публиковать |
| `PUT /publications/{id}/schedule` | `channel_id` и `publish_at` с часовым поясом |
| `DELETE /publications/{id}/schedule` | Отмена и возврат в черновик |

Проверка не меняет текст: исправления применяет пользователь через `PATCH`.
Время публикации должно быть хотя бы на минуту позже текущего и не дальше года.
Текст уходит в отложенные первым, альбом — на минуту позже. Если альбом не
запланировался, публикация получает статус `failed` с причиной в `error`, а
повтор того же запроса планирует только альбом. Пока сообщения в отложенных,
изменение текста и иллюстраций возвращает `409`, а `POST /publications/bulk-delete`
пропускает такие публикации и не учитывает их в `deleted`: сначала отмени публикацию.
Бюджеты ожидания AI и Telegram задают `AI_REQUEST_SECONDS` (120) и
`TELEGRAM_REQUEST_SECONDS` (60) в окружении Compose.

## Web UI

Compose собирает интерфейс в контейнер `web`: nginx раздаёт сборку Vite на
`http://127.0.0.1:3000` и передаёт запросы `/api/*` в Gateway без префикса. После
`docker compose up -d --build --wait` интерфейс работает с настоящими сервисами.

Раздел «Учётные данные» работает с Credentials целиком: создание записей разных
видов, группы, подпись «Откуда», доп. поля, копирование из списка, экспорт и импорт
JSON. Обязательные поля помечены звёздочкой. Незаполненное поле только краснеет, а
пояснения к ошибкам формата и подсказки всплывают при наведении и фокусе, не сдвигая
форму. Поле «Машинный ключ» появляется после выбора сервиса в «Доступ сервисам».

Для разработки интерфейса с перезагрузкой на лету запусти dev-сервер Vite. Он ходит в
Gateway на `http://127.0.0.1:8000` через свой прокси. Нужен Node.js 22 или новее.

```powershell
Set-Location frontend
npm install
npm run dev
```

Без запущенного стенда используй `npm run dev:mock`: данные подставляет поддельный API.
Другой адрес Gateway задаётся переменной `GATEWAY_URL`. Подробнее — в
[README фронтенда](../frontend/README.md).

## Проверка состояния

- `GET http://127.0.0.1:8000/health` проверяет сам Gateway.
- `GET http://127.0.0.1:8000/check_all_services` возвращает сводку по Gateway, семи Python-сервисам и двум Go-сервисам. При сбое зависимости Gateway возвращает `200` со статусом `error` и причиной для этого сервиса. Остальные результаты остаются в ответе.

```powershell
Invoke-RestMethod -Uri 'http://127.0.0.1:8000/check_all_services' |
    ConvertTo-Json -Depth 10
```

В сводном ответе имя сервиса служит ключом, а внутри остаётся `status` и при сбое `error`. Фрагмент ответа:

```json
{
  "gateway": {"status": "ok"},
  "development": {"status": "ok"}
}
```

Отдельный `/health` возвращает оба поля, например `{"status":"ok","service":"gateway"}`.

Gateway сравнивает имя в ответе с запрошенным сервисом: ответ Diary не может подтвердить
работоспособность Development даже при `status=ok`.

Docker healthcheck приложений проверяет локальный `/health`: у Python через
`urllib.request`, у Go через `wget`. Он подтверждает доступность HTTP-процесса.
Сводная проверка Gateway дополнительно проверяет сетевую доступность и формат ответов зависимостей.
PostgreSQL и Redis имеют отдельные Docker healthcheck и не включены в `/check_all_services`.
Готовность бизнес-сценариев и подключения приложений к хранилищам эти проверки не подтверждают.
Исключение — Workflow: его `/health` возвращает `503` после трёх ошибок подряд в цикле
публикации команд или обработки переходов и до следующего успешного цикла.

## PostgreSQL и Redis

| Компонент | Образ | Адрес внутри Compose | Постоянное хранилище |
| --- | --- | --- | --- |
| PostgreSQL | `postgres:18-alpine` | `postgres:5432` | `postgres_data:/var/lib/postgresql` |
| Redis | `redis:8.4-alpine` | `redis:6379` | `redis_data:/data` |

PostgreSQL доступен с хоста по `127.0.0.1:15432`. Для DBeaver используй базу
`conductor`, пользователя `development` и пароль из тома секретов:

```powershell
docker compose run --rm --no-deps --entrypoint cat development /run/conductor/secrets/development_db_password
```

 Сервисы в Compose подключаются по `postgres:5432`.
Команды проверки Redis выполняются через `docker compose exec`.
Development подключается к PostgreSQL при запуске Alembic. `conductor_admin` —
административная роль, созданная при инициализации PostgreSQL.

### API проектов Development

Запросы отправляй в Gateway по адресу `http://127.0.0.1:8000`.

| Метод и путь | Результат |
| --- | --- |
| `POST /projects` | Создаёт проект и возвращает объект `{"id":"<uuid>"}` с кодом `201` |
| `GET /projects/{project_id}` | Возвращает проект или `404` |
| `PATCH /projects/{project_id}` | Обновляет переданные поля или возвращает `404` |
| `POST /projects/bulk-delete` | Возвращает количество удалённых проектов в теле `{"deleted": N}` |
| `GET /projects` | Возвращает страницу `{items, next_cursor}` |

Для создания нужны `name` и абсолютный `local_path`.
Дополнительно можно указать `description`, `repository` и `default_branch` (по умолчанию `main`).
При обновлении пропущенные поля сохраняют значения. `null` очищает `description` или `repository`.

Список принимает точные фильтры `name` и `default_branch`, сортировку
`sort_by=name` или `sort_by=created_at` и направление `direction=asc` или `desc`.
По умолчанию записи отсортированы по UUID, размер страницы — 20, допустимый `limit` — 1–100.
Для следующей страницы передай значение `next_cursor` в параметре `cursor`
и сохрани фильтры и сортировку. Некорректный курсор возвращает `400`.
Gateway передаёт статус Development. При сбое соединения возвращает `503`, при таймауте — `504`.

Для сквозной проверки в Compose запусти PostgreSQL, Development и Gateway.
Роль и схема Development уже должны быть подготовлены по инструкции выше.

```powershell
docker compose up -d --build --wait postgres development gateway

$base = 'http://127.0.0.1:8000/projects'
$project = @{
    name = 'Compose smoke test'
    local_path = 'C:\Code\smoke-project'
    default_branch = 'release/smoke'
} | ConvertTo-Json
$projectId = (Invoke-RestMethod -Method Post -Uri $base -ContentType 'application/json' -Body $project).id

docker compose restart development
docker compose up -d --wait development

Invoke-RestMethod -Uri "$base/$projectId"
Invoke-RestMethod -Uri "${base}?default_branch=release%2Fsmoke&sort_by=created_at&direction=desc"
$ids = ConvertTo-Json -InputObject @($projectId) -Compress
Invoke-RestMethod -Method Post -Uri "$base/bulk-delete" -ContentType 'application/json' -Body $ids
```

После перезапуска ожидается тот же UUID, имя и значение `default_branch`.
Последняя команда удаляет созданный для проверки проект.

В Python CI интеграционные тесты Development, Wishlist, Diary, Credentials и
Publications применяют миграции к отдельному PostgreSQL. Для локального запуска этих тестов задай `DB_*` тестовой базы и выполни:

```powershell
$env:CONDUCTOR_TEST_POSTGRES = "1"
python -m pytest tests
```

Для отдельного запуска и диагностики:

```powershell
docker compose up -d --wait postgres redis
docker compose ps postgres redis
docker compose logs --tail 100 postgres redis
```

PostgreSQL healthcheck использует `pg_isready`: он проверяет, принимает ли сервер
подключения, но не подтверждает пароль и права приложения. Redis healthcheck ожидает
ответ `PONG` на `PING`.

Redis сохраняет операции в журнал AOF (`appendonly yes`) с синхронизацией
`appendfsync everysec`. При аварии возможна потеря примерно последней секунды записей.
Политика `noeviction` запрещает вытеснение ключей при достижении лимита памяти;
сам лимит `maxmemory` сейчас не задан.

### Проверка PostgreSQL

Открой SQL-консоль (если изменены имя пользователя или БД, подставь свои значения):

```powershell
docker compose exec postgres psql -U conductor_admin -d conductor
```

Выполни в `psql`:

```sql
SELECT current_database(), current_user;

CREATE SCHEMA IF NOT EXISTS infra_smoke;
CREATE TABLE IF NOT EXISTS infra_smoke.persistence_check (
    id integer PRIMARY KEY,
    note text NOT NULL
);
INSERT INTO infra_smoke.persistence_check (id, note)
VALUES (1, 'postgres survives container recreation')
ON CONFLICT (id) DO UPDATE SET note = EXCLUDED.note;

SELECT * FROM infra_smoke.persistence_check;
```

Для выхода введи `\q`. Схема `infra_smoke` содержит только данные ручной проверки.

### Проверка Redis Streams

В PowerShell:

```powershell
docker compose exec redis redis-cli PING
docker compose exec redis redis-cli XADD conductor:infra-smoke '*' message hello
docker compose exec redis redis-cli XRANGE conductor:infra-smoke - +
```

Ожидаются `PONG`, идентификатор созданного сообщения и сообщение с полем `message=hello`.
Повторный `XADD` добавляет новое сообщение.

### Проверка сохранности данных

После записи тестовых данных пересоздай только контейнеры хранилищ:

```powershell
docker compose up -d --force-recreate --wait postgres redis
docker compose exec postgres psql -U conductor_admin -d conductor -c 'SELECT * FROM infra_smoke.persistence_check;'
docker compose exec redis redis-cli XRANGE conductor:infra-smoke - +
```

Данные должны сохраниться: именованные volumes существуют независимо от контейнеров.
Сохранность данных при пересоздании контейнеров проверяется вручную.
Volumes обеспечивают сохранность при пересоздании контейнеров, но не заменяют резервные копии.

Обычный `docker compose down` сохраняет volumes. **`docker compose down -v` удаляет
volumes проекта вместе с данными**, поэтому для повседневной остановки он не используется.

Переменные `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` применяются при
инициализации пустого хранилища. Изменение `.env` не меняет существующего пользователя,
базу и пароль. В PostgreSQL 18 volume монтируется в `/var/lib/postgresql`;
при смене основной версии требуется отдельно планировать обновление данных.

## Логи, обновление и остановка

```powershell
docker compose logs --tail 100 gateway task-manager notifications

# Следить за логами; выйти — Ctrl+C.
docker compose logs -f --tail 100 gateway

# После изменения кода пересобрать конкретный сервис.
docker compose up -d --build --wait task-manager
```

Изменения `common_go` требуют пересборки обоих Go-сервисов:

```powershell
docker compose up -d --build --wait task-manager notifications
```

Обычный `docker compose restart` не пересобирает код и не применяет изменения настроек Compose.
На остановку Go-контейнеров отведено 15 секунд: HTTP-сервер ждёт активные запросы до 10 секунд,
затем при необходимости принудительно закрывает соединения.

Чтобы остановить сервисы, выполни `docker compose down` из корня репозитория.

## Python-тесты

Для тестов используется отдельное окружение `.venv` в корне проекта и файл
`requirements-test.txt`. Если окружение ещё не создано:

```powershell
py -3.13 -m venv .venv
```

Активация не обязательна: можно явно указывать интерпретатор окружения.

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-test.txt
.\.venv\Scripts\python.exe -m pytest tests -v
```

Запуск с покрытием строк и ветвлений:

```powershell
.\.venv\Scripts\python.exe -m pytest tests --cov=services --cov-branch --cov-report=term-missing
```

Для HTML-отчёта:

```powershell
.\.venv\Scripts\python.exe -m pytest tests --cov=services --cov-branch --cov-report=html
Start-Process .\htmlcov\index.html
```

Тесты вызывают FastAPI через `httpx.ASGITransport`. Для проверок Gateway
`httpx.MockTransport` подменяет сеть и воспроизводит ответы, сбои и таймауты.
Тесты миграций, CRUD и курсорной пагинации на реальной базе запускаются с
`CONDUCTOR_TEST_POSTGRES=1` и настройками `DB_*` тестового PostgreSQL.

## Go-тесты

Каждая из папок `services/common_go`, `services/task-manager` и `services/notifications`
содержит отдельный Go-модуль. Команда из одного модуля не проверяет соседние модули.

Из корня репозитория:

```powershell
Push-Location services/common_go
try {
    go test ./... -v -count=1 -timeout 45s -coverprofile=coverage.out
    go vet ./...
    go tool cover '-func=coverage.out'
} finally {
    Pop-Location
}
```

В PowerShell аргументы `-func=coverage.out` и `-html=coverage.out` передаются в кавычках.
Для открытия HTML-отчёта выполни из `services/common_go`:

```powershell
go tool cover '-html=coverage.out'
```

Общие тесты проверяют healthcheck, ошибку занятого порта, отмену контекста,
завершение активного запроса и принудительное закрытие после таймаута остановки.
Последний сценарий занимает около 10 секунд. Для HTTP-тестов используются локальные временные порты.

Проверь также сборку и статический анализ обоих сервисов из корня репозитория:

```powershell
foreach ($service in 'task-manager', 'notifications') {
    Push-Location "services/$service"
    try {
        go test ./...
        go vet ./...
    } finally {
        Pop-Location
    }
}
```

Task Manager проверяет предел повторных доставок и обработку ошибок ответа Worker.
Notifications проверяет приём событий разработки и отправку в Telegram без утечки токена.
Интеграционный тест очереди Task Manager запускается с адресом изолированного Redis в
`REDIS_QUEUE_TEST_ADDR`, иначе пропускается. Процент покрытия `common_go` не включает точки входа сервисов.
Отчёты `.coverage`, `htmlcov` и `coverage.out` являются локальными результатами и исключены из Git.

## Тесты Web UI

Тесты фронтенда запускаются из папки `frontend` и не требуют стенда: ответы Gateway
подменяет поддельный API.

```powershell
Push-Location frontend
try {
    npm ci
    npm run check
    npx playwright install chromium
    npm run test:e2e
} finally {
    Pop-Location
}
```

`npm run check` запускает ESLint, проверку типов, тесты Vitest с покрытием и сборку.
Порог покрытия задан в `frontend/vitest.config.ts`. HTML-отчёт покрытия появляется в
`frontend/coverage/index.html`. `npm run test:e2e` поднимает интерфейс в режиме моков и
проходит основные сценарии в Chromium, в том числе в узком окне. Подробнее — в
[README Web UI](../frontend/README.md#тесты).

## Объём проверок

Локальные тесты не заменяют запуск собранного стенда. После изменений Dockerfile,
Compose или адресов сервисов повтори `docker compose up -d --build --wait` и запрос
к `/check_all_services`. При изменениях хранилищ повтори также SQL-проверку,
проверку Redis Streams и сохранности данных из раздела выше.
Общий CI проверяет pre-commit, форматирование Go и Compose. Python CI запускает
тесты с PostgreSQL, проверяет сгенерированный контракт очереди и отдельным job
поднимает стенд Compose, чтобы проверить решения о конфликтах Git через Gateway. Go CI запускает
`go vet` и тесты с `-race`. Frontend CI проверяет форматирование, ESLint, типы,
тесты с порогом покрытия и сборку, а отдельным job проходит сквозные сценарии в
Chromium. Для полного локального прогона включи проверки
PostgreSQL и укажи адрес Gateway отдельного тестового стенда:

```powershell
# DB_* должны указывать на тестовую базу
$env:CONDUCTOR_TEST_POSTGRES = '1'
$env:QUEUE_TEST_GATEWAY_URL = 'http://127.0.0.1:8000'
.\.venv\Scripts\python.exe -m pytest tests -q
```

Сквозная проверка Git `tests/test_workflow_git_compose.py` в таком прогоне
пропускается: ей нужны `WORKFLOW_GIT_FIXTURE` и стенд с оверлеем
`tests/compose.workflow-git.yaml`, как в job `workflow-git` файла `python-ci.yml`.
