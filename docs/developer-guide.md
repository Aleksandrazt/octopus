# Инструкция разработчика

Как поднять стенд, где лежат настройки и секреты, как устроен репозиторий, как добавить сервис и
как запускать проверки. Правила кода — в [AGENTS.md](../AGENTS.md) и
[code-style.md](code-style.md), Git — в [git-conventions.md](git-conventions.md).

## Требования

- Docker Desktop с Linux-движком и Docker Compose 2.24.7 или новее. В 2.24.6 контейнер с
  несколькими сетями иногда не подключается к одной из них.
- PowerShell для команд ниже; все команды стенда выполняются из корня репозитория.
- Python 3.13 для локальных тестов, Go 1.25.1 или новее для Go-тестов, Node.js 22 или новее для
  Web UI. Для запуска стенда они не нужны: сборка идёт в Docker.

## Структура репозитория

| Путь | Что лежит |
| --- | --- |
| `services/<сервис>` | Код сервиса: `main.py` (HTTP), `service.py` (сценарии), `db/` (репозитории), `models/`, `schema/`, `migrations/`, `.env.example` |
| `services/common`, `services/common_go` | [Общие библиотеки](services/common.md) Python и Go |
| `services/images` | Dockerfile образов Python, Go, Backup и Exporter |
| `frontend` | [Web UI](../frontend/README.md) |
| `tests` | Python-тесты всех сервисов и оверлей Compose для сквозной проверки Git |
| `scripts/windows` | Запуск, ярлыки, копии, перенос данных, установщик |
| `docs` | Документация, [описания сервисов](services/README.md), диаграммы |
| `docker-compose.yaml` | Стенд целиком |
| `.env.example` | Необязательные общие настройки Compose |

Локальные и создаваемые при работе файлы исключены из Git: `.env`, `.env.blocks`, `.local/`
(журналы скриптов), `.code-roots/` (заглушки незаданных папок с кодом), `backups/`, `exports/`,
отчёты покрытия.

## Стенд

```powershell
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps -a
```

При первом запуске `secrets-init` создаёт секреты, PostgreSQL инициализирует базу, `db-init`
создаёт роли и схемы, сервисы применяют миграции Alembic и стартуют
([подробно](services/infrastructure.md)). Все контейнеры, кроме `secrets-init` и `db-init`
(`exited (0)`), должны стать `healthy`. Web UI — `http://127.0.0.1:3000`, Gateway —
`http://127.0.0.1:8000`, PostgreSQL — `127.0.0.1:15432`.

| Действие | Команда |
| --- | --- |
| Журнал сервиса | `docker compose logs -f --tail 100 gateway` |
| Пересобрать один сервис | `docker compose up -d --build --wait tracker` |
| После изменения `common_go` | `docker compose up -d --build --wait task-manager` |
| Остановить | `docker compose down` |
| Сводка здоровья | `Invoke-RestMethod http://127.0.0.1:8000/check_all_services` |

`docker compose restart` не пересобирает код и не применяет изменения Compose.
**`docker compose down -v` удаляет тома вместе с базой и мастер-ключом.**

### Настройки

- Сервис читает `services/<сервис>/.env.example`, затем необязательный `services/<сервис>/.env`
  (исключён из Git) с твоими значениями. Gateway, Planner, Telegram, `telegram-watch`,
  Tracker, Notes и Publications между ними читают ещё `.env.blocks`.
- Корневой `.env` необязателен: имя базы и администратора, начальные значения секретов, папки с
  кодом `CODE_ROOT_1..3`, `GIT_SSH_DIR`, `TRACKER_MEDIA_DIR`, `WATCH_BIND`, пароли копий и
  архивов, пределы ресурсов контейнеров, `OCTOPUS_BLOCKS`. Все переменные с пояснениями — в
  `.env.example`.
- Реальные значения не попадают в `.env.example`.

### Секреты

Секреты создаёт `secrets-init` в томе `secrets` и раскладывает каждому сервису в его том
`secrets-<сервис>` только нужные файлы. Сервис получает путь через переменную `<ИМЯ>_FILE`,
например `DB_PASSWORD_FILE`; непустая переменная `<ИМЯ>` важнее файла. В коде секрет читается
через `secret_setting` (`services/common/config.py`).

Внешние секреты (вебхук Битрикс24, Apple ID, токен бота) хранятся записями Credentials с
машинным ключом и читаются сервисом при каждом использовании через
`services/common/secrets.py`, поэтому замена значения не требует перезапуска. Переменные окружения
сервиса служат запасным вариантом, если записи нет.

Копия мастер-ключа:

```powershell
docker compose run --rm --no-deps --entrypoint cat credentials /run/octopus/secrets/credentials_keys
```

### Ресурсы контейнеров

| Сервис | Память | Процессор | Процессы |
| --- | --- | --- | --- |
| execution-worker | `WORKER_MEM_LIMIT=2g` | `WORKER_CPUS=2` | `WORKER_PIDS_LIMIT=512` |
| tracker | `TRACKER_MEM_LIMIT=4g` | `TRACKER_CPUS=2` | `TRACKER_PIDS_LIMIT=512` |
| exporter | `EXPORTER_MEM_LIMIT=2g` | `EXPORTER_CPUS=1` | `EXPORTER_PIDS_LIMIT=256` |
| backup | `BACKUP_MEM_LIMIT=1g` | `BACKUP_CPUS=1` | `BACKUP_PIDS_LIMIT=128` |

Docker не запустит контейнер, если `*_CPUS` больше числа процессоров Docker Desktop.

### Обновление старого стенда

- **После аудита безопасности** (декабрь 2026). `docker compose up -d --build --wait` создаст
  недостающие секреты (токен Gateway в Credentials, пароль Redis, токен Worker) и пересоздаст
  контейнеры в новых сетях; старая сеть `default` больше не используется. Redis теперь требует
  пароль, поэтому Workflow и Task Manager пересоздаются вместе с ним. Exporter работает от
  пользователя 10001: на Linux дай этому uid запись в `EXPORT_DIR`. Если ссылки бота открывались
  с телефона, задай `WATCH_BIND` явно. Worker больше не запоминает незнакомые SSH-серверы:
  добавь сервер в `known_hosts` хоста.
- **Со схемы с паролями в `.env`.** Перенеси `POSTGRES_PASSWORD` в корневой `.env`, а
  `DB_PASSWORD` каждого сервиса — туда же как `<СЕРВИС>_DB_PASSWORD`, и удали `DB_*` из `.env`
  сервисов. `CREDENTIALS_KEYS` перенеси в корневой `.env` до первого запуска `secrets-init` или
  оставь в `services/credentials/.env`. Файл `infrastructure/.env` больше не читается. Настройки
  Worker из прежнего каталога `services/execution-worker` перенеси в
  `services/execution_worker/.env`.

### Доступ по сети

Gateway и Web UI принимают только хосты `localhost` и `127.0.0.1`. Чтобы открыть Vite или Gateway
по IP компьютера, добавь имя в `GATEWAY_ALLOWED_HOSTS` в `services/gateway/.env`. Документация
API `/docs` включается `GATEWAY_DOCS=1`. Go-сервисы вне Docker слушают все интерфейсы, пока не
задан `HTTP_HOST=127.0.0.1`.

## Web UI

```powershell
Set-Location frontend
npm install
npm run dev:mock   # поддельный API, стенд не нужен
npm run dev        # настоящий Gateway на http://127.0.0.1:8000
```

Устройство, правила разделов и библиотека компонентов — в [README фронтенда](../frontend/README.md).

## Добавление сервиса

1. Код в `services/<сервис>` по образцу существующего: HTTP-обработчики проверяют вход и формируют
   ответ, прикладной сервис ведёт сценарий, репозиторий работает с базой, клиенты — с внешними
   вызовами. Типовой CRUD — `services/common/crud_routes.py`.
2. Имя — в `Service` (`services/common/constant/enums.py`) и `frontend/src/api/services.ts`.
3. Сервис с базой: миграции Alembic в `migrations/`, `alembic.ini`, сборка с целью `migrated`.
   В `docker-compose.yaml` — блок по образцу Wishlist: `<<: *database`, `DB_USER` с именем
   сервиса, `DB_PASSWORD_FILE`, том `secrets-<сервис>` только для чтения,
   `depends_on: *postgres-dependency`. Тот же том подключи к `secrets-init` в
   `/run/octopus/services/<сервис>` и объяви в `volumes`.
4. Сервис без базы — дополнительно в `SERVICES_WITHOUT_DATABASE` в
   `services/secrets_init/specs.py`. Общий секрет нескольких сервисов описывается в
   `SHARED_FILES` там же.
5. Сети — только те, где есть реальные вызовы (обычно `apps` и `database`).
6. Маршруты Gateway — модуль `services/gateway/tables/<сервис>.py` с таблицей `Route`, адрес —
   `<СЕРВИС>_URL` в `services/gateway/.env.example`.
7. Необязательные связи с другими разделами — через `<СЕРВИС>_URL`, пустой адрес выключает связь.
8. Если у сервиса есть данные для переноса — блок в `services/exporter/blocks.py` и
   `scripts/windows/blocks.json`; том файлов — в `backup` и `exporter`.
9. Раздел Web UI — запись в `frontend/src/app/sections.ts` и папка `src/features/<раздел>`.
10. Тесты в `tests/test_<сервис>.py` и описание в `docs/services/<сервис>.md`.
11. Ачивки раздела — каталог и метрики по образцу из [описания Achievements](services/achievements.md#как-добавить-ачивки-разделу).

Состав томов, сети и пути `*_FILE` сверяет `tests/test_service_catalog.py`, зависимости
`requirements.txt` — `tests/test_service_requirements.py`, миграции — `test_service_migrations.py`.

## Тесты

### Python

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-test.txt
.\.venv\Scripts\python.exe -m pytest tests -v
.\.venv\Scripts\python.exe -m pytest tests --cov=services --cov-branch --cov-report=term-missing
```

Тесты вызывают FastAPI через `httpx.ASGITransport`, сеть Gateway подменяет `httpx.MockTransport`.
Часть тестов включается переменными окружения:

| Переменная | Что включает |
| --- | --- |
| `OCTOPUS_TEST_POSTGRES=1` и `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` тестовой базы | Миграции и API сервисов на настоящем PostgreSQL, `db-init`, exporter |
| `QUEUE_TEST_GATEWAY_URL=http://127.0.0.1:8000` | Очередь задач и сценарии на поднятом стенде (`test_task_queue.py`, `test_scenarios.py`) |
| `WORKFLOW_GIT_FIXTURE` | Сквозная проверка конфликтов Git (`test_workflow_git_compose.py`) со стендом из оверлея `tests/compose.workflow-git.yaml` |

Не направляй `DB_*` на рабочую базу стенда: тесты создают и удаляют схемы.

### Go

Каждая папка — отдельный модуль, команда из одного не проверяет соседний.

```powershell
Push-Location services/common_go
try { go test ./... -count=1 -timeout 45s; go vet ./... } finally { Pop-Location }
Push-Location services/task-manager
try { go test ./...; go vet ./... } finally { Pop-Location }
```

Интеграционный тест очереди Task Manager нужен адрес изолированного Redis в
`REDIS_QUEUE_TEST_ADDR`. Контракт очереди после изменения `queue_contract.py` пересобери:
`python -m services.common_go.task.generate`.

### Тесты Web UI

```powershell
Push-Location frontend
try { npm ci; npm run check; npx playwright install chromium; npm run test:e2e } finally { Pop-Location }
```

`npm run check` — ESLint, типы, Vitest с порогом покрытия и сборка; `test:e2e` — Playwright на
поддельном API, в том числе на узком экране.

### Ручные проверки стенда

После изменений Dockerfile, Compose или адресов сервисов повтори
`docker compose up -d --build --wait` и `/check_all_services`. При изменениях хранилищ проверь,
что данные переживают пересоздание контейнеров:

```powershell
docker compose up -d --force-recreate --wait postgres redis
```

## CI

Все проверки запускаются на PR и push в `main`.

| Workflow | Что проверяет |
| --- | --- |
| `ci.yml` | pre-commit (Ruff, Markdown, YAML, Dockerfile, общие проверки), `gofmt`, `docker compose config` |
| `python-ci.yml` | Тесты Python с PostgreSQL и покрытием, контракт очереди (`generate --check`); отдельные job поднимают стенд и проверяют решения о конфликтах Git, а на Windows — скрипты установки и удаления |
| `go-ci.yml` | `go vet` и тесты с `-race` для `common_go` и `task-manager` (с Redis) |
| `frontend-ci.yml` | Prettier, ESLint, типы, Vitest с порогом покрытия, сборка; отдельный job — Playwright |

Локально те же проверки стиля:

```powershell
pre-commit run --all-files
```

Ruff настроен в `pyproject.toml`: Python 3.13, строка до 100 символов, правила E, F, I, B, UP.

## Документация

- Изменение поведения сервиса — правка его описания в `docs/services/`; новые настройки — в
  таблицу «Настройки» и в `.env.example`.
- Изменение того, что видит пользователь, — правка [user-guide.md](user-guide.md).
- Изменение связей, сетей, данных или безопасности — правка [architecture.md](architecture.md).
- Планы и баги ведутся в «Командном центре», а не в документах.
