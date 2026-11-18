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
```

Compose читает настройки каждого сервиса из его `.env`. В шаблоне Gateway указаны адреса сервисов внутри сети Compose. Если у тебя уже есть `services/gateway/.env`, добавь из `.env.example` недостающие ключи с суффиксом `_URL` перед запуском.

Порты Go-сервисов и соответствующие настройки Gateway:

| Сервис | Настройка в его `.env` | Настройка в `services/gateway/.env` |
|---|---|---|
| Task Manager | `PORT=8080` | `TASK_MANAGER_URL=http://task-manager:8080` |
| Notifications | `PORT=8081` | `NOTIFICATIONS_URL=http://notifications:8081` |

При изменении порта обнови соответствующий URL в Gateway. Имена `task-manager` и
`notifications` разрешаются внутри сети Compose. Порты сервисов на хост не публикуются;
общая точка входа доступна только локально на `127.0.0.1:8000`.

Проверь конфигурацию, собери образы и дождись готовности контейнеров:

```powershell
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps -a
```

У всех десяти контейнеров ожидается состояние `healthy`.
Go-образы собираются в два этапа вместе с локальным модулем `services/common_go`;
готовый бинарник работает под непривилегированным пользователем.

## Проверка состояния

- `GET http://127.0.0.1:8000/health` проверяет сам Gateway.
- `GET http://127.0.0.1:8000/check_all_services` возвращает статусы всех десяти сервисов: Gateway, семи Python-сервисов и двух Go-сервисов. При недоступности или таймауте зависимости шлюз возвращает `503`; при ошибочном HTTP-ответе, невалидном теле или несовпадении имени сервиса — `502`. При ошибке возвращается ответ с `detail`, а не частичная сводка.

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

Docker healthcheck проверяет локальный `/health` каждого контейнера: у Python через
`urllib.request`, у Go через `wget`. Он подтверждает доступность HTTP-процесса.
Сводная проверка Gateway дополнительно проверяет сетевую доступность и формат ответов зависимостей.
Готовность бизнес-сценариев, PostgreSQL и Redis эти проверки пока не подтверждают.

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

Тесты проверяют `/health`, маршрутизацию, агрегацию Gateway, сетевые ошибки,
таймауты, неверные ответы и несовпадение имени сервиса. Контейнеры для них не нужны:
FastAPI вызывается через `TestClient`, а сеть Gateway заменяется `httpx.MockTransport`.
`httpx` используется самим Gateway, `httpx2` — тестовым клиентом Starlette.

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

У сервисов пока нет собственных тестовых файлов, поэтому `[no test files]` ожидаем:
эта команда проверяет сборку. Процент покрытия `common_go` не включает точки входа сервисов.
Отчёты `.coverage`, `htmlcov` и `coverage.out` являются локальными результатами и исключены из Git.

## Объём проверок

Локальные тесты не заменяют запуск собранного стенда. После изменений Dockerfile,
Compose или адресов сервисов повтори `docker compose up -d --build --wait` и запрос
к `/check_all_services`. CI для тестов и линтеров будет настраиваться отдельным этапом.
