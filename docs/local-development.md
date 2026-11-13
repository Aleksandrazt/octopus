# Локальный запуск

Запусти Docker Desktop. Из корня репозитория создай локальные настройки в PowerShell. Если файл уже существует, команда сохранит его.

```powershell
$services = 'gateway', 'development', 'workflow', 'publications', 'diary',
            'wishlist', 'credentials', 'execution-worker'
foreach ($service in $services) {
    $path = "services/$service/.env"
    if (-not (Test-Path -LiteralPath $path)) {
        Copy-Item -LiteralPath "$path.example" -Destination $path
    }
}
docker compose up -d --build
```

Compose читает настройки каждого сервиса из его `.env`. В шаблоне Gateway указаны адреса сервисов внутри сети Compose. Если у тебя уже есть `services/gateway/.env`, добавь из `.env.example` недостающие ключи с суффиксом `_URL` перед запуском.

- `GET http://127.0.0.1:8000/health` проверяет сам Gateway.
- `GET http://127.0.0.1:8000/check_all_services` возвращает статусы Gateway и всех Python-сервисов. При недоступности сервиса шлюз возвращает `503`, при ошибочном HTTP-ответе или невалидном теле — `502`. У новых сервисов `/health` проверяет запуск HTTP-процесса.

В сводном ответе имя сервиса служит ключом, а внутри остаётся только `status`. Фрагмент ответа:

```json
{
  "gateway": {"status": "ok"},
  "development": {"status": "ok"}
}
```

Отдельный `/health` возвращает оба поля, например `{"status":"ok","service":"gateway"}`.

Чтобы остановить сервисы, выполни `docker compose down` из корня репозитория.
