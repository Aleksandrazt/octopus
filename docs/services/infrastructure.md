# Инфраструктура стенда

PostgreSQL, Redis и два одноразовых контейнера подготовки: `secrets-init` и `db-init`. Порядок
первого запуска: `secrets-init` создаёт секреты → PostgreSQL инициализирует базу → `db-init`
создаёт роли и схемы → сервисы применяют миграции Alembic и стартуют.

## PostgreSQL

| Параметр | Значение |
| --- | --- |
| Образ | `postgres:18-alpine` |
| Адрес | `postgres:5432` в сети `database`; с хоста — `127.0.0.1:15432` |
| Тома | `postgres_data:/var/lib/postgresql`, `secrets-postgres` (только пароль администратора) |
| Сети | `database`, `credentials-database`, `postgres-outside` (публикация порта) |
| Здоровье | `pg_isready`: сервер принимает подключения, пароль и права не проверяются |

Один экземпляр на все сервисы, у каждого своя роль и схема с тем же именем. Межсервисных внешних
ключей нет. База — `POSTGRES_DB` (`octopus`), администратор — `POSTGRES_USER`
(`octopus_admin`). Эти переменные и пароль применяются только при инициализации пустого тома. При
смене основной версии PostgreSQL обновление данных нужно планировать отдельно.

SQL-консоль и пароль роли для DBeaver:

```powershell
docker compose exec postgres psql -U octopus_admin -d octopus
docker compose run --rm --no-deps --entrypoint cat development /run/octopus/secrets/development_db_password
```

## Redis

| Параметр | Значение |
| --- | --- |
| Образ | `redis:8.4-alpine` |
| Адрес | `redis:6379` в сети `queue` |
| Тома | `redis_data:/data`, `secrets-redis` (пароль) |
| Здоровье | `PONG` на `PING` |

Транспорт фоновых задач (поток `tasks`, хеши `task:<id>`, поток `tasks:invalid`), не источник
истины: состояние сценариев лежит в PostgreSQL. Журнал AOF с `appendfsync everysec` — при аварии
теряется примерно последняя секунда; политика `noeviction`, предел `maxmemory` не задан. Redis
требует пароль:

```powershell
$redis = 'REDISCLI_AUTH=$(cat /run/octopus/secrets/redis_password) redis-cli --no-auth-warning'
docker compose exec redis sh -c "$redis PING"
```

## secrets-init

Код `services/secrets_init`. Запускается без сети (`network_mode: none`) перед всеми сервисами.

- Создаёт в томе `secrets` недостающие секреты и никогда не меняет существующие: пароль
  администратора PostgreSQL, пароли ролей, мастер-ключ Credentials `credentials_keys`, токены
  сервисов к Credentials (Development, Execution Worker, Gateway, Planner, Telegram), пароль Redis,
  токен Worker и ключ подписи ссылок `watch_link_key`.
- Начальное значение берётся из корневого `.env` (`POSTGRES_PASSWORD`, `<СЕРВИС>_DB_PASSWORD`,
  `<СЕРВИС>_CREDENTIALS_TOKEN`, `CREDENTIALS_KEYS`, `REDIS_PASSWORD`, `WORKER_TOKEN`,
  `WATCH_LINK_KEY`), только пока файла ещё нет.
- Состав стенда берёт из томов `secrets-<сервис>`, смонтированных в `/run/octopus/services`.
  Роль в базе получает каждый такой сервис, кроме перечисленных в `SERVICES_WITHOUT_DATABASE`
  (`specs.py`). Общие секреты нескольких сервисов описаны в `SHARED_FILES`.
- Каждому сервису кладёт в его том только его файлы; лишние удаляет. Тома сервисов
  пересобираются при каждом запуске, их можно удалять.

## db-init

Код `services/db_init`. Запускается после готовности PostgreSQL, сервисы с базой ждут его успешного
завершения.

- Подключается администратором и для каждого файла `<сервис>_db_password` создаёт роль с `LOGIN`
  и схему во владении этой роли, если их ещё нет. Существующие роли и схемы не меняются, повтор
  ничего не делает.
- Чтобы сменить пароль созданной роли, выполни `ALTER ROLE` в `psql` и запиши новый пароль в файл
  тома `secrets`.

```powershell
docker compose logs secrets-init db-init
docker compose run --rm db-init
```

После работы оба контейнера остаются в состоянии `exited (0)`.

## Тесты

`tests/test_secrets_init.py`, `test_db_init.py` (PostgreSQL), `test_service_catalog.py` (тома,
сети и пути `*_FILE` в Compose).
