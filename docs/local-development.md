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

Создай локальные настройки. Если `.env` уже существует, команда сохранит его.

```powershell
$services = 'gateway', 'development', 'workflow', 'publications', 'diary',
            'wishlist', 'credentials', 'execution-worker', 'task-manager', 'notifications'
foreach ($service in $services) {
    $path = "services/$service/.env"
    if (-not (Test-Path -LiteralPath $path)) {
        Copy-Item -LiteralPath "$path.example" -Destination $path
    }
}

if (-not (Test-Path -LiteralPath infrastructure/.env)) {
    Copy-Item -LiteralPath infrastructure/.env.example -Destination infrastructure/.env
}
```

Compose читает настройки каждого сервиса из его `.env`. В шаблоне Gateway указаны адреса сервисов внутри сети Compose. Если у тебя уже есть `services/gateway/.env`, добавь из `.env.example` недостающие ключи с суффиксом `_URL` перед запуском.

Перед первым запуском задай собственный `POSTGRES_PASSWORD` в `infrastructure/.env`.
Остальные настройки шаблона: `POSTGRES_DB=conductor`, `POSTGRES_USER=conductor_admin`.
Локальные `.env` исключены из Git; реальные пароли не должны попадать в `.env.example`.

Порты Go-сервисов и соответствующие настройки Gateway:

| Сервис | Настройка в его `.env` | Настройка в `services/gateway/.env` |
| --- | --- | --- |
| Task Manager | `PORT=8080` | `TASK_MANAGER_URL=http://task-manager:8080` |
| Notifications | `PORT=8081` | `NOTIFICATIONS_URL=http://notifications:8081` |

При изменении порта обнови соответствующий URL в Gateway. Имена `task-manager` и
`notifications` разрешаются внутри сети Compose. Порты сервисов на хост не публикуются;
общая точка входа доступна только локально на `127.0.0.1:8000`.

Один раз для каждой новой базы подготовь роль и схему Development. Заполни `DB_*`
в `services/development/.env`, затем открой SQL-консоль администратора:

```powershell
docker compose up -d --wait postgres
docker compose exec postgres psql -U conductor_admin -d conductor
```

Если роли `development` ещё нет, создай её командой `CREATE ROLE development LOGIN;`
и задай пароль через `\password development`. Укажи тот же пароль в `DB_PASSWORD`.
Затем создай схему и выйди из `psql` командой `\q`:

```sql
CREATE SCHEMA IF NOT EXISTS development AUTHORIZATION development;
```

Для Workflow заполни `DB_*` в `services/workflow/.env`. В той же базе создай
роль `workflow` командой `CREATE ROLE workflow LOGIN;`, задай пароль через
`\password workflow` и выполни `CREATE SCHEMA workflow AUTHORIZATION workflow;`.
При запуске контейнер Workflow выполняет версионные миграции Alembic от имени этой роли.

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

У всех двенадцати контейнеров ожидается состояние `healthy`: десять приложений,
PostgreSQL и Redis.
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
Workflow передаёт весь JSON-объект результата. Ошибка обработчика или несовместимый
тип результата завершают запуск со статусом `failed`.

`GET /runs/{run_id}` возвращает состояние, имя текущего или последнего шага,
его `task_id`, результаты завершённых шагов в `completed` и причину ошибки.
Повторная отправка того же определения с тем же UUID сохраняет прогресс. При
изменении определения для занятого UUID Gateway возвращает `409`.

## Проверка состояния

- `GET http://127.0.0.1:8000/health` проверяет сам Gateway.
- `GET http://127.0.0.1:8000/check_all_services` возвращает сводку по Gateway, семи Python-сервисам и двум Go-сервисам. При сбое зависимости Gateway возвращает `200` со статусом `error` и причиной для этого сервиса. Остальные результаты остаются в ответе.

```powershell
Invoke-RestMethod -Uri 'http://127.0.0.1:8000/check_all_services' |
    ConvertTo-Json -Depth 10
```

В сводном ответе имя сервиса служит ключом, а внутри остаётся только `status`. Фрагмент ответа:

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

## PostgreSQL и Redis

| Компонент | Образ | Адрес внутри Compose | Постоянное хранилище |
| --- | --- | --- | --- |
| PostgreSQL | `postgres:18-alpine` | `postgres:5432` | `postgres_data:/var/lib/postgresql` |
| Redis | `redis:8.4-alpine` | `redis:6379` | `redis_data:/data` |

PostgreSQL доступен с хоста по `127.0.0.1:15432`. Для DBeaver используй имя базы,
пользователя и пароль из `DB_NAME`, `DB_USER` и `DB_PASSWORD` в
`services/development/.env`. Сервисы в Compose подключаются по `postgres:5432`.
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

В Python CI интеграционные тесты Development применяют миграции к отдельному
PostgreSQL. Для локального запуска этих тестов задай `DB_*` тестовой базы и выполни:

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
Для Notifications ожидается `[no test files]`. Процент покрытия `common_go` не включает точки входа сервисов.
Отчёты `.coverage`, `htmlcov` и `coverage.out` являются локальными результатами и исключены из Git.

## Объём проверок

Локальные тесты не заменяют запуск собранного стенда. После изменений Dockerfile,
Compose или адресов сервисов повтори `docker compose up -d --build --wait` и запрос
к `/check_all_services`. При изменениях хранилищ повтори также SQL-проверку,
проверку Redis Streams и сохранности данных из раздела выше.
Общий CI проверяет pre-commit, форматирование Go и Compose. Python CI запускает
тесты с PostgreSQL и проверяет сгенерированный контракт очереди. Go CI запускает
`go vet` и тесты с `-race`. Для полного локального прогона включи проверки
PostgreSQL и укажи адрес Gateway отдельного тестового стенда:

```powershell
# DB_* должны указывать на тестовую базу
$env:CONDUCTOR_TEST_POSTGRES = '1'
$env:QUEUE_TEST_GATEWAY_URL = 'http://127.0.0.1:8000'
.\.venv\Scripts\python.exe -m pytest tests -q
```
